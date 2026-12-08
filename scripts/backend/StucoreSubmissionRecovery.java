import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class StucoreSubmissionRecovery {
    static final long ASSIGNMENT = 1057L;
    static final String FILENAME = "retry.txt";

    record Snapshot(Map<String, Integer> tableCounts, long submission, long student, long file,
                    Path path, int submissions, Map<String, String> manifest) {}

    interface Readback {
        void check(DriverManagerDataSource restored, long submission, String filename, String content) throws Exception;
    }

    static void run(JdbcTemplate source, boolean mysql, Path support, Readback readback) throws Exception {
        // The caller already stopped the fixture HTTP server and closed the writers' pool.
        Path live = StucoreSubmissionAttachments.UPLOAD_ROOT;
        Path staging = Files.createTempDirectory(Path.of(".").toAbsolutePath(), "restore-drill-");
        Path backup = staging.resolve("backup-files");
        Path hiddenOriginal = staging.resolve("original-unmounted");
        Path dump = staging.resolve("fixture.sql").toAbsolutePath().normalize();
        var target = new DriverManagerDataSource();
        if (mysql) {
            var origin = (DriverManagerDataSource) source.getDataSource();
            String sourceUrl = java.util.Objects.requireNonNull(origin.getUrl());
            if (!sourceUrl.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/stucore_submission_smoke\\?.+")) {
                throw new IllegalStateException("not the disposable source JDBC URL");
            }
            target.setUrl(sourceUrl.replace("/stucore_submission_smoke?", "/stucore_submission_restore?"));
            target.setUsername(origin.getUsername());
            target.setPassword(origin.getPassword());
        } else {
            target.setUrl("jdbc:h2:file:" + staging.resolve("stucore_submission_restore").normalize()
                    + ";MODE=MySQL;LOCK_TIMEOUT=10000");
        }
        Snapshot before = snapshot(source, live);
        String content = Files.readString(before.path());
        long captureStart = System.nanoTime();
        if (mysql) mysql(support, "dump", dump);
        else source.execute("SCRIPT TO '" + dump.toString().replace("'", "''") + "'");
        if (Files.size(dump) == 0) throw new AssertionError("database backup is empty");
        copyTree(live, backup);
        StucoreSubmissionJdbc.eq(manifest(backup), before.manifest());
        long captureMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - captureStart);

        long restoreStart = System.nanoTime();
        if (mysql) {
            JdbcTemplate jdbc = new JdbcTemplate(target);
            StucoreSubmissionJdbc.eq(jdbc.queryForObject("SELECT DATABASE()", String.class),
                    "stucore_submission_restore");
            StucoreSubmissionJdbc.eq(jdbc.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()", Integer.class), 0);
            mysql(support, "restore", dump);
        } else {
            new JdbcTemplate(target).execute("RUNSCRIPT FROM '" + dump.toString().replace("'", "''") + "'");
        }

        // Retain the stored absolute path, as when remounting a replacement disk at the same target.
        Files.move(live, hiddenOriginal);
        try {
            if (Files.exists(before.path())) throw new AssertionError("original disk was not detached");
            copyTree(backup, live);
            if (Files.isSameFile(before.path(), hiddenOriginal.resolve(live.relativize(before.path())))) {
                throw new AssertionError("readback would use the original file");
            }
            var recovered = new JdbcTemplate(target);
            Snapshot after = snapshot(recovered, live);
            StucoreSubmissionJdbc.eq(after, before);
            int initialDownloads = downloads(source, before.file());
            StucoreSubmissionJdbc.eq(downloads(recovered, after.file()), initialDownloads);
            readback.check(target, after.submission(), FILENAME, content);
            StucoreSubmissionJdbc.eq(downloads(recovered, after.file()), initialDownloads + 1);
            StucoreSubmissionJdbc.eq(downloads(source, before.file()), initialDownloads);
            String legacy = System.getenv("STUCORE_LEGACY_CLASSPATH");
            if (legacy != null && !legacy.isBlank()) {
                runLegacy(target, legacy, after.submission(), content);
                StucoreSubmissionJdbc.eq(downloads(recovered, after.file()), initialDownloads + 2);
                StucoreSubmissionJdbc.eq(downloads(source, before.file()), initialDownloads);
                StucoreSubmissionJdbc.eq(snapshot(recovered, live), before);
                System.out.println("PASS legacy readback on candidate recovery: verified rows and hashes unchanged; restored download count incremented");
            }
            long restoreMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - restoreStart);
            System.out.printf("PASS isolated backup/restore: counts %s; %d attachment hashes matched; "
                            + "teacher download and ZIP match restored bytes; backup=%d ms restore+verify=%d ms%n",
                    after.tableCounts(), after.manifest().size(), captureMs, restoreMs);
        } finally {
            if (Files.exists(live)) Files.move(live, staging.resolve("recovered-files"));
            Files.move(hiddenOriginal, live);
        }
    }

    private static void runLegacy(DriverManagerDataSource target, String classpath, long submission, String content)
            throws Exception {
        var command = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-cp", classpath, "StucoreSubmissionJdbc", "--restored-readback", Long.toString(submission), content);
        command.environment().put("STUCORE_RESTORED_JDBC", target.getUrl());
        Process process = command.inheritIO().start();
        if (!process.waitFor(40, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            throw new IllegalStateException("legacy readback timed out");
        }
        if (process.exitValue() != 0) throw new IllegalStateException("legacy readback failed");
    }

    static void legacyReadback(long submission, String content) throws Exception {
        String jdbc = java.util.Objects.requireNonNull(System.getenv("STUCORE_RESTORED_JDBC"));
        var target = new DriverManagerDataSource();
        if (jdbc.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/stucore_submission_restore\\?.+")) {
            target.setUsername("stucore_smoke");
            target.setPassword(java.util.Objects.requireNonNull(System.getenv("STUCORE_MYSQL_PASSWORD")));
        } else {
            String sandbox = Path.of(".").toAbsolutePath().normalize().toString();
            if (!jdbc.startsWith("jdbc:h2:file:" + sandbox + "/restore-drill-")
                    || !jdbc.endsWith("/stucore_submission_restore;MODE=MySQL;LOCK_TIMEOUT=10000")) {
                throw new IllegalStateException("not a disposable recovery JDBC URL");
            }
            jdbc += ";IFEXISTS=TRUE";
        }
        target.setUrl(jdbc);
        StucoreSubmissionJdbc.recoveredReadback(target, submission, FILENAME, content);
        System.out.println("PASS legacy application: teacher download, ZIP and student published grade");
    }

    private static int downloads(JdbcTemplate jdbc, long file) {
        return jdbc.queryForObject("SELECT download_count FROM file_records WHERE id = ?", Integer.class, file);
    }

    private static Snapshot snapshot(JdbcTemplate jdbc, Path live) throws Exception {
        var counts = new LinkedHashMap<String, Integer>();
        for (String table : List.of("assignments", "submissions", "file_records", "grades")) {
            counts.put(table, jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Integer.class));
        }
        long submission = jdbc.queryForObject("SELECT id FROM submissions WHERE assignment_id = ?",
                Long.class, ASSIGNMENT);
        long student = jdbc.queryForObject("SELECT student_id FROM submissions WHERE id = ?", Long.class, submission);
        int submissions = jdbc.queryForObject("SELECT submission_count FROM assignments WHERE id = ?",
                Integer.class, ASSIGNMENT);
        StucoreSubmissionJdbc.eq(submissions, 1);
        long file = jdbc.queryForObject("SELECT id FROM file_records WHERE related_id = ? AND original_name = ?",
                Long.class, submission, FILENAME);
        var link = jdbc.queryForMap("SELECT uploader_id, related_id, related_type FROM file_records WHERE id = ?", file);
        StucoreSubmissionJdbc.eq(((Number) link.get("uploader_id")).longValue(), student);
        StucoreSubmissionJdbc.eq(((Number) link.get("related_id")).longValue(), submission);
        StucoreSubmissionJdbc.eq(link.get("related_type"), "submission");
        Path path = Path.of(jdbc.queryForObject("SELECT file_path FROM file_records WHERE id = ?", String.class, file));
        if (!path.isAbsolute() || !path.toRealPath().startsWith(live.toRealPath())) {
            throw new AssertionError("attachment points outside fixture");
        }
        return new Snapshot(counts, submission, student, file, path, submissions, manifest(live));
    }

    private static Map<String, String> manifest(Path root) throws Exception {
        var hashes = new TreeMap<String, String>();
        try (var paths = Files.walk(root)) {
            for (Path path : paths.toList()) {
                if (Files.isSymbolicLink(path)) throw new AssertionError("unexpected symbolic link");
                if (Files.isRegularFile(path)) {
                    var sha = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(path));
                    hashes.put(root.relativize(path).toString(), HexFormat.of().formatHex(sha));
                }
            }
        }
        if (hashes.isEmpty()) throw new AssertionError("fixture has no attachments");
        return hashes;
    }

    private static void copyTree(Path source, Path target) throws Exception {
        try (var paths = Files.walk(source)) {
            for (Path path : paths.toList()) {
                Path destination = target.resolve(source.relativize(path));
                if (Files.isSymbolicLink(path)) throw new AssertionError("unexpected symbolic link");
                if (Files.isDirectory(path)) Files.createDirectory(destination);
                else Files.copy(path, destination);
            }
        }
    }

    private static void mysql(Path support, String verb, Path dump) throws Exception {
        var command = new ProcessBuilder("bash", support.resolve("submission-mysql-recovery.sh").toString(), verb);
        command.redirectError(ProcessBuilder.Redirect.INHERIT);
        if ("dump".equals(verb)) command.redirectOutput(dump.toFile());
        else command.redirectInput(dump.toFile()).redirectOutput(ProcessBuilder.Redirect.INHERIT);
        Process process = command.start();
        if (!process.waitFor(30, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            throw new IllegalStateException("fixture MySQL backup/restore timed out");
        }
        if (process.exitValue() != 0) throw new IllegalStateException("fixture MySQL " + verb + " failed");
    }
}
