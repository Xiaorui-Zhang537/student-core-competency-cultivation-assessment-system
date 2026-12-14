import json, urllib.request, urllib.error
BASE = None
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
PASSWORD="Synthetic-Run1-Test-Only"

def call(route, token=None, data=None, content_type=None, method=None):
    headers={}
    if token: headers["Authorization"]="Bearer "+token
    if isinstance(data,dict):
        data=json.dumps(data).encode()
        content_type="application/json"
    if content_type: headers["Content-Type"]=content_type
    rq=urllib.request.Request(BASE+route,data=data,headers=headers,method=method)
    try:
        with HTTP.open(rq,timeout=65) as response:
            return response.status,response.read()
    except urllib.error.HTTPError as e:
        return e.code,e.read()

def api(route,token=None,data=None):
    status,payload=call(route,token,data)
    try: result=json.loads(payload)
    except ValueError: raise AssertionError((route,status,"non-json response")) from None
    assert status==200 and result.get("code")==200,(route,status,result.get("code"),"unexpected response")
    return result.get("data")

def login(name, id, role):
    session=api("/auth/login",None,dict(username=name,password=PASSWORD))
    assert session["user"]["id"]==id and session["user"]["role"].lower()==role
    assert len(session["accessToken"])>40
    return session["accessToken"]

def run(port):
    if not isinstance(port, int) or not 0 < port < 65536:
        raise ValueError("Expected valid local HTTP port.")
    global BASE
    BASE = f"http://127.0.0.1:{port}/api"
    student=login("fixturestudent",2001,"student")
    teacher=login("fixtureteacher",9,"teacher")
    print("PASS normal HTTP login: synthetic student and teacher")
    assignment="/assignments/1058"
    answer="Synthetic ordinary student submission"
    attachment=b"Synthetic only: full candidate attachment bytes\n"
    boundary="test-boundary-stucore-r1"
    upload=(
        f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nsubmission\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="relatedId"\r\n\r\n1058\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.txt"\r\n'
        'Content-Type: text/plain\r\n\r\n'
    ).encode()+attachment+f"\r\n--{boundary}--\r\n".encode()
    status,payload=call("/files/upload",student,upload,"multipart/form-data; boundary="+boundary)
    result=json.loads(payload)
    assert status==200 and result.get("code")==200,("upload",status,result.get("code"),"unexpected response")
    file_id=result["data"]["id"]
    print("PASS student attachment upload")
    submitted=api(assignment+"/submit",student,dict(content=answer,fileIds=[file_id]))
    own=api(assignment+"/submission",student)
    assert own["id"]==submitted["id"] and own["studentId"]==2001 and own["content"]==answer
    print("PASS student submit and read back own assignment")
    status,payload=call(f"/files/{file_id}/download",teacher)
    assert status==200 and payload==attachment,("teacher download",status)
    print("PASS teaching account downloads exact synthetic bytes")
    roster="/teachers/students/basic?courseId=7"
    def student_average():
        rows=api(roster,teacher)["items"]
        assert len(rows)==1 and rows[0]["studentId"]==2001,rows
        return rows[0]["averageGrade"]
    assert student_average()==0.0
    grade=api("/grades",teacher,dict(studentId=2001,assignmentId=1058,submissionId=submitted["id"],score=88,maxScore=100,status="draft",feedback="Fixture feedback"))
    assert grade["graderId"]==9 and grade["status"]=="draft"
    assert student_average()==0.0
    api(f"/grades/{grade['id']}/publish",teacher,{})
    assert student_average()==88.0
    print("PASS roster mean refresh after draft and published grade, no stale data")
    published=api("/grades/student/2001/assignment/1058",student)
    assert published["id"]==grade["id"] and published["graderId"]==9
    assert published["status"]=="published" and published["submissionId"]==submitted["id"]
    assert published["score"]==88 and published["feedback"]=="Fixture feedback"
    assert api(assignment+"/submission",student)["status"]=="graded"
    print("PASS teacher draft, publish and student reads 88/100 with feedback")
    student_catalog=api("/ai/models?surface=assistant",student)
    teacher_catalog=api("/ai/models?surface=assistant",teacher)
    assert student_catalog["audience"]=="student" and teacher_catalog["audience"]=="teacher"
    assert {m["id"] for m in student_catalog["models"]}=={"volc/doubao-seed-2.0-lite","volc/doubao-seed-2.0-mini"}
    assert student_catalog["defaultModel"]=="volc/doubao-seed-2.0-lite" and student_catalog["showSelector"]
    assert [m["id"] for m in teacher_catalog["models"]]==["volc/doubao-seed-2.0-pro"]
    assert teacher_catalog["defaultModel"]=="volc/doubao-seed-2.0-pro" and not teacher_catalog["showSelector"]
    assert api("/ai/models?surface=voice",student)==dict(surface="voice",audience="student",defaultModel="",models=[],showSelector=False)
    assert api("/ai/models?surface=voice",teacher)["defaultModel"]=="volc/voice-realtime"
    assert api("/ai/models?surface=grading",teacher)["defaultModel"]=="volc/doubao-seed-2.0-pro"
    admin=login("fixtureadmin",101,"admin")
    items=api("/admin/ai/models/visibility",admin)["items"]
    assert any(i["surface"]=="voice" and i["audience"]=="student" and not i["visible"] and not i["defaultModel"] for i in items)
    assert any(i["surface"]=="voice" and i["audience"]=="teacher" and i["modelId"]=="volc/voice-realtime" and i["defaultModel"] for i in items)
    print("PASS normal logins and typed student/teacher/admin model catalog reads")
    # Native DB inspection matches IDs returned by the HTTP workflow without a data dump.
    return {"submission": int(submitted["id"]), "grade": int(grade["id"]), "file": int(file_id)}

def verify_restored(port, observed):
    global BASE
    BASE = f"http://127.0.0.1:{port}/api"
    student = login("fixturestudent", 2001, "student")
    teacher = login("fixtureteacher", 9, "teacher")
    own = api("/assignments/1058/submission", student)
    assert own["id"] == observed["submission"] and own["status"] == "graded"
    assert own["content"] == "Synthetic ordinary student submission"
    grade = api("/grades/student/2001/assignment/1058", student)
    assert grade["id"] == observed["grade"] and grade["status"] == "published"
    assert grade["score"] == 88 and grade["feedback"] == "Fixture feedback"
    status, body = call(f"/files/{observed['file']}/download", teacher)
    assert status == 200 and body == b"Synthetic only: full candidate attachment bytes\n"
    print("PASS restored app normal logins, submission, exact grade/feedback and teacher attachment bytes")
