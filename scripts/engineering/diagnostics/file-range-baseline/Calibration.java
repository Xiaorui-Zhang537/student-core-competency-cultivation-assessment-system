import java.nio.file.*;
import java.nio.*;
import java.nio.channels.*;
import java.util.*;
import jdk.jfr.*;
import java.time.Duration;

class Calibration {
  static void whole(Path f) throws Exception {
    byte[] all = Files.readAllBytes(f);
    byte[] sample = Arrays.copyOfRange(all, 3*1024*1024, 3*1024*1024+65536);
    if (sample.length!=65536 || all.length!=8388608) throw new AssertionError();
    System.out.println("whole file plus copied 64KiB result");
  }
  static void bounded(Path f) throws Exception {
    try(FileChannel c = FileChannel.open(f, StandardOpenOption.READ)) {
      c.position(3*1024*1024);ByteBuffer b=ByteBuffer.allocate(65536);
      while(b.hasRemaining()) if(c.read(b)<0) throw new AssertionError();
      if(b.position()!=65536) throw new AssertionError();
    }
    System.out.println("bounded positional 64KiB read");
  }
  public static void main(String[] args)throws Exception{
    Path root=Path.of(args[0]).toAbsolutePath();
    Path whole=root.resolve("calibration-whole.bin"),bounded=root.resolve("calibration-bounded.bin");
    byte[] data=new byte[8388608];new Random(31791).nextBytes(data);Files.write(whole,data);Files.write(bounded,data);
    try(Recording r=new Recording()) {
      r.enable("jdk.FileRead").withThreshold(Duration.ZERO).withStackTrace();
      r.start();whole(whole);bounded(bounded);r.stop();r.dump(root.resolve("calibration.jfr"));
    }
  }
}
