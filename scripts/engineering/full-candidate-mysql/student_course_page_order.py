"""Check the normal signed-in student course pages on one stationary MySQL classroom fixture."""
import journey

STUDENT = 5882100
COUNT = 27


def course(n):
    # Course ID order differs from both enrollment ID order and title order.
    return 5882200 + 17 * n % COUNT


def seed(db):
    titles, enrollments = [], []
    for n in range(COUNT):
        tag = 'even' if n % 2 == 0 else 'odd'
        titles.append(f"({course(n)},'Tie {tag} {n}',9,'published',0)")
        # 24 rows at one timestamp span three pages. Two NULL dates tie at the end.
        stamp = "'2026-01-04'" if n == 0 else "NULL" if n >= 25 else "'2026-01-03'"
        enrollments.append(f"({5882300+n},{STUDENT},{course(n)},'active',{stamp})")
    db.sql(f"""
        INSERT INTO users(id,username,email,password,role,status,email_verified)
        SELECT {STUDENT},'student_page_order','student-page-order@example.test',password,'student','active',TRUE
        FROM users WHERE id=2001;
        INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES {','.join(titles)};
        INSERT INTO enrollments(id,student_id,course_id,status,enrolled_at) VALUES {','.join(enrollments)};
        INSERT INTO lessons(id,course_id,title,order_index) VALUES (5882400,{course(8)},'Complete',1);
        INSERT INTO lesson_progress(student_id,lesson_id,course_id,completed) VALUES ({STUDENT},5882400,{course(8)},1);
    """.encode())


def verify(port, db):
    seed(db)
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("student_page_order", STUDENT, "student")
    ordered = [0, *range(24, 0, -1), 26, 25]
    for size, even_only in [(12, False), (5, False), (5, True)]:
        expected = [n for n in ordered if not even_only or n % 2 == 0]
        count = (len(expected) + size - 1) // size
        query = "&q=Tie%20even" if even_only else ""
        for page in [*range(1, count + 1), 2, 1]:
            result = journey.api(f"/students/my-courses/paged?page={page}&size={size}{query}", token)
            assert (result['page'], result['size'], result['total'], result['totalPages']) == (page,size,len(expected),count)
            portion = expected[(page-1)*size:page*size]
            assert [(int(r['id']),r['progress']) for r in result['items']] == [
                (course(n),100 if n == 8 else 0) for n in portion
            ], ('unexpected enrollment order or progress', size, even_only, page)
    print("PASS native student course order: 27 enrollments, 24 tied and 2 NULL dates; "
          "page sizes 12 and 5, filtered pages, revisits, course identities and progress unchanged.")
