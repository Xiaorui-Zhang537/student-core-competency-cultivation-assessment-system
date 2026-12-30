"""Normal teacher invitations and student roster changes: identical membership/notice writes on isolated fixtures."""
import argparse
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port,db,logfile,side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    teacher=journey.login("fixtureteacher",9,"teacher")
    student=journey.login("fixturestudent",2001,"student")
    cid=818200
    root=f"/courses/{cid}"
    title="Synthetic seminar"
    known=list(range(818300,818500))
    extra=[818504,2001,818502]
    values=",".join(f"({i},'s{i}','s{i}@example.test','unused','student')" for i in known+[818504,818502])
    db.sql(("INSERT INTO users(id,username,email,password,role) VALUES "+values).encode())
    db.sql(f"INSERT INTO courses(id,title,content,teacher_id,enrollment_count,status,deleted) VALUES ({cid},'{title}',REPEAT('z',32000),9,200,'published',0)".encode())
    db.sql(("INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES "+
            ",".join(f"({cid},{i},'active','2026-01-01')" for i in known)).encode())
    nickname=db.sql(b"SELECT COALESCE(nickname,username) FROM users WHERE id=2001")
    assert db.sql(b"SELECT COUNT(*) FROM notifications")=="0"
    members=[*known]
    notices=[]
    results={}
    course="CourseMapper."
    en="EnrollmentMapper."
    nc="NotificationMapper."
    full=course+"selectCourseById"
    header=full if side=="old" else course+"selectCourseRosterHeader"
    check_ids=en+"selectEnrolledStudentIds"
    dec=course+"updateEnrollmentCount"
    def notice(recipient,sender,caption,body,priority):
        return (str(recipient),str(sender),caption,body,"course",priority,str(cid),"course","0","0","1","1")
    def request(label,user,method,path,data,expected,ok=True):
        start=logfile.stat().st_size
        status,raw=journey.call(root+path,user,data,method=method)
        packet=json.loads(raw)
        assert (status==200 and packet["code"]==200)==ok,(side,label,status,packet)
        with logfile.open("rb") as f:
            f.seek(start); logs=f.read().decode(errors="replace")
        base=r"(?m)^com\.noncore\.assessment\.mapper\."
        traced=r"((?:CourseMapper|EnrollmentMapper|NotificationMapper)\.\w+)"
        binds=re.findall(base+traced+r"\s+==>\s+Parameters:",logs)
        assert binds==expected,(side,label,binds,expected)
        for name,sql in re.findall(base+traced+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)",logs):
            if name not in (full,header): continue
            cols,tail=re.sub(r"\s+"," ",sql.lower().strip()).removeprefix("select ").split(" from courses c ",1)
            if name==full:
                assert tail=="left join users u on c.teacher_id = u.id where c.id = ? and c.deleted = false" and len(re.findall(r"\bc\.\w+",cols))==25,(name,cols,tail)
            else:
                assert tail=="where c.id = ? and c.deleted = false" and re.split(r",\s*",cols)==["c.id","c.title","c.teacher_id as teacherid"],(name,cols,tail)
        stored=db.sql(f"SELECT student_id,status,enrolled_at IS NOT NULL FROM enrollments WHERE course_id={cid} ORDER BY id".encode())
        assert stored.splitlines()==[f"{i}\tactive\t1" for i in members],(side,label,len(members))
        assert db.sql(f"SELECT enrollment_count,OCTET_LENGTH(content) FROM courses WHERE id={cid}".encode())==f"{len(members)}\t32000"
        delivered=db.sql(b"SELECT user_id,sender_id,title,content,type,priority,related_id,related_type,is_read,deleted,created_at IS NOT NULL,updated_at IS NOT NULL FROM notifications ORDER BY id")
        assert [tuple(line.split("\t")) for line in delivered.splitlines()]==notices,(side,label,delivered,notices)
        print(f"PASS {side} {label}: {len(members)} registered, {len(notices)} ordered in-app notices; physical mapper sequence {binds}")
        results[label]=(status,packet,stored,delivered)
    for i in extra:
        notices.append(notice(i,9,"加入课程","你已被添加到课程《"+title+"》","normal"))
    members+=extra
    request("mixed-200-known-and-three-new",teacher,"POST","/students/invite",
            {"studentIds":[*known,extra[0],known[12],extra[1],extra[2]]},
            [full,check_ids,en+"batchInsertEnrollments",dec,header,nc+"batchInsertNotifications"])
    request("already-enrolled-repeated",teacher,"POST","/students/invite",
            {"studentIds":[extra[2],known[7],extra[2],*reversed(known)]},[full,check_ids])
    members.remove(extra[0])
    notices.append(notice(extra[0],9,"课程移除","你已被移出课程《"+title+"》","normal"))
    request("remove",teacher,"DELETE",f"/students/{extra[0]}",None,
            [full,en+"deleteEnrollment",dec,header,nc+"insertNotification"])
    request("previously-removed",teacher,"DELETE",f"/students/{extra[0]}",None,[full,en+"deleteEnrollment"],False)
    members.remove(2001)
    notices.append(notice(9,2001,"学生退课",nickname+" 退出了课程《"+title+"》","low"))
    request("leave",student,"DELETE","/enroll",None,[en+"checkEnrollmentExists",en+"deleteEnrollment",dec,header,nc+"insertNotification"])
    request("previously-left",student,"DELETE","/enroll",None,[en+"checkEnrollmentExists"],False)
    return results


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", type=Path, required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--image", required=True)
    args = p.parse_args()
    root, java = args.root.resolve(strict=True), args.java.resolve(strict=True)
    check.require(__debug__, "Run without -O")
    versions = ("old","app")
    jars = [root/v/"backend/target/student-assessment-system-1.0.5.jar" for v in versions]
    schemas = [check.preflight(jar,(root/f"{v}.sha256").read_text().strip()) for v,jar in zip(versions,jars)]
    check.require(schemas[0] == schemas[1] and schemas[0][1] == 46,"Unexpected packaged schema")
    results=[]
    with tempfile.TemporaryDirectory(prefix="stucore-invitation-") as tmp:
        for v,jar,schema in zip(versions,jars,schemas):
            folder=Path(tmp)/v
            folder.mkdir()
            db=check.DisposableMySql(folder,args.image)
            try:
                port=db.create()
                check.initialize(db,*schema)
                jtmp,cfg=check.app_options(folder)
                cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg+=["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                      "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                      "--spring.output.ansi.enabled=never","--logging.pattern.console=%logger %msg%n",
                      "--logging.level.com.noncore.assessment.mapper.EnrollmentMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.CourseMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.NotificationMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0]==results[1], "Membership HTTP results or ordered stored roster/notices differ"
    print("PASS mixed 204-ID and repeated 203-ID teacher invitations, remove and leave; unchanged full ownership lookup, six paired normal/stale requests, three notification header reads 26 to 3 columns")

if __name__=="__main__":
    main()
