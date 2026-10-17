import sqlite3
c=sqlite3.connect(":memory:")
c.executescript("""
CREATE TABLE terms(id TEXT,center_id TEXT,code TEXT,display_name TEXT,start_date TEXT,end_date TEXT,updated_at TEXT);
CREATE TABLE term_weeks(id TEXT,term_id TEXT,code TEXT,ordinal INTEGER,start_date TEXT,end_date TEXT,rhythm_key TEXT,updated_at TEXT);
CREATE TABLE running_classes(id TEXT,center_id TEXT,operational_name TEXT,weekday_iso INTEGER,status TEXT,updated_at TEXT);
CREATE TABLE student_profiles(id TEXT,display_name TEXT,status TEXT,updated_at TEXT);
CREATE TABLE student_visits(student_profile_id TEXT,center_id TEXT);
CREATE TABLE house_memberships(id TEXT,student_id TEXT);
CREATE TABLE open_studio_member_center_assignments(house_membership_id TEXT,center_id TEXT,effective_from TEXT,effective_until_exclusive TEXT);
CREATE TABLE subscriptions(id TEXT,student_profile_id TEXT,lifecycle TEXT,service_starts_on TEXT,weekly_session_commitment INTEGER,updated_at TEXT);
CREATE TABLE enrollments(subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);
""")
a="A"; b="B"
c.executemany("INSERT INTO terms VALUES(?,?,?,?,?,?,?)",[("tA",a,"A","A","2026-01-01","2026-12-31","now"),("tB",b,"B","B","2026-01-01","2026-12-31","now")])
c.executemany("INSERT INTO term_weeks VALUES(?,?,?,?,?,?,?,?)",[("wA","tA","A",1,"2026-01-01","2026-01-07","R","now"),("wB","tB","B",1,"2026-01-01","2026-01-07","R","now")])
c.executemany("INSERT INTO running_classes VALUES(?,?,?,?,?,?)",[("cA",a,"A",1,"ACTIVE","now"),("cB",b,"B",1,"ACTIVE","now")])
c.executemany("INSERT INTO student_profiles VALUES(?,?,?,?)",[("sA","A","ACTIVE","now"),("sB","B","ACTIVE","now")])
c.executemany("INSERT INTO student_visits VALUES(?,?)",[("sA",a),("sB",b)])
c.executemany("INSERT INTO subscriptions VALUES(?,?,?,?,?,?)",[("subA","sA","ACTIVE","2026-01-01",2,"now"),("subB","sB","ACTIVE","2026-01-01",2,"now")])
c.executemany("INSERT INTO enrollments VALUES(?,?,?,?)",[("subA","cA","2026-01-01",None),("subB","cB","2026-01-01",None)])
pred={
"operating_terms":("terms","r.center_id=?",[a]),
"term_weeks":("term_weeks","EXISTS (SELECT 1 FROM terms t WHERE t.id=r.term_id AND t.center_id=?)",[a]),
"classes":("running_classes","r.center_id=?",[a]),
"students":("student_profiles","EXISTS (SELECT 1 FROM student_visits v WHERE v.student_profile_id=r.id AND v.center_id=? UNION SELECT 1 FROM house_memberships h JOIN open_studio_member_center_assignments a ON a.house_membership_id=h.id WHERE h.student_id=r.id AND a.center_id=? AND a.effective_from<=datetime('now') AND (a.effective_until_exclusive IS NULL OR a.effective_until_exclusive>datetime('now')) UNION SELECT 1 FROM subscriptions sub JOIN enrollments e ON e.subscription_id=sub.id JOIN running_classes rc ON rc.id=e.running_class_id WHERE sub.student_profile_id=r.id AND sub.lifecycle='ACTIVE' AND rc.center_id=? AND e.effective_from_local_date<=date('now','+7 hours') AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now','+7 hours')))",[a,a,a]),
"subscriptions":("subscriptions","EXISTS (SELECT 1 FROM enrollments e JOIN running_classes rc ON rc.id=e.running_class_id WHERE e.subscription_id=r.id AND rc.center_id=? AND e.effective_from_local_date<=date('now','+7 hours') AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now','+7 hours')))",[a])
}
for resource,(table,where,params) in pred.items():
 rows=[r[0] for r in c.execute("SELECT r.id FROM "+table+" r WHERE "+where+" ORDER BY r.id",params)]
 assert len(rows)==1 and rows[0] in ("tA","wA","cA","sA","subA"),(resource,rows)
 print(resource,rows)
print("SQLITE_MULTI_CENTER_PASS 5/5")
