PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE IF NOT EXISTS person (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK(trim(name) <> ''),
    email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(email LIKE '_%@_%'),
    capacity INTEGER NOT NULL DEFAULT 100 CHECK(capacity BETWEEN 0 AND 100)
);
CREATE TABLE IF NOT EXISTS annual_plan (
    year INTEGER PRIMARY KEY CHECK(year BETWEEN 1900 AND 9998),
    goal TEXT NOT NULL CHECK(trim(goal) <> '')
);
CREATE TABLE IF NOT EXISTS project (
    id INTEGER PRIMARY KEY,
    year INTEGER NOT NULL REFERENCES annual_plan,
    name TEXT NOT NULL CHECK(trim(name) <> ''),
    owner INTEGER NOT NULL REFERENCES person,
    UNIQUE(year, name)
);
CREATE TABLE IF NOT EXISTS task (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES project,
    parent_id INTEGER,
    title TEXT NOT NULL CHECK(trim(title) <> ''),
    background TEXT NOT NULL CHECK(trim(background) <> ''),
    next_step TEXT NOT NULL CHECK(trim(next_step) <> ''),
    status TEXT NOT NULL DEFAULT 'planned'
        CHECK(status IN ('planned','active','blocked','done','cancelled')),
    UNIQUE(project_id,id),
    FOREIGN KEY(project_id,parent_id) REFERENCES task(project_id,id)
);
-- A parent must already exist. Fixed IDs and parents prevent cycles on edits.
CREATE TRIGGER IF NOT EXISTS task_parent BEFORE INSERT ON task
WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM task WHERE id=NEW.parent_id AND project_id=NEW.project_id)
BEGIN
    SELECT RAISE(ABORT,'父任务必须已存在且属于同一项目');
END;
CREATE TRIGGER IF NOT EXISTS task_structure BEFORE UPDATE OF id,parent_id,project_id ON task
BEGIN
    SELECT RAISE(ABORT,'任务层级固定');
END;
CREATE TABLE IF NOT EXISTS allocation (
    task_id INTEGER NOT NULL REFERENCES task,
    person_id INTEGER NOT NULL REFERENCES person,
    monday TEXT NOT NULL CHECK(date(monday,'+0 days') IS monday AND strftime('%w',monday)='1'),
    percent INTEGER NOT NULL CHECK(percent BETWEEN 1 AND 100),
    PRIMARY KEY(task_id,person_id,monday)
);
CREATE VIEW IF NOT EXISTS workload AS
SELECT a.person_id, p.name, a.monday, sum(a.percent) AS booked,
       p.capacity, p.capacity-sum(a.percent) AS remaining
FROM allocation a JOIN person p ON p.id=a.person_id JOIN task t ON t.id=a.task_id
WHERE t.status NOT IN ('cancelled','done')
GROUP BY a.person_id,a.monday;
CREATE VIEW IF NOT EXISTS project_status AS
SELECT p.id,p.year,p.name,u.name AS owner,count(t.id) AS tasks,
       sum(CASE WHEN t.status='done' THEN 1 ELSE 0 END) AS done,
       sum(CASE WHEN t.status='blocked' THEN 1 ELSE 0 END) AS blocked,
       CASE WHEN count(t.id)=0 THEN '待拆解'
            WHEN max(t.status='blocked') THEN '有阻塞'
            WHEN min(t.status='done') THEN '已完成'
            WHEN max(t.status IN ('active','done')) THEN '进行中'
            ELSE '待启动' END AS state
FROM project p JOIN person u ON u.id=p.owner
LEFT JOIN task t ON t.project_id=p.id AND t.status!='cancelled'
    AND NOT EXISTS(SELECT 1 FROM task child WHERE child.parent_id=t.id)
GROUP BY p.id;
CREATE INDEX IF NOT EXISTS task_children ON task(parent_id);
CREATE INDEX IF NOT EXISTS allocation_week ON allocation(monday,person_id);
CREATE TABLE IF NOT EXISTS external_note (
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    task_id INTEGER NOT NULL REFERENCES task,
    summary TEXT NOT NULL,
    url TEXT,
    PRIMARY KEY(source,external_id,task_id)
);
CREATE TABLE IF NOT EXISTS delivery (
    person_id INTEGER NOT NULL REFERENCES person,
    monday TEXT NOT NULL,
    recipient TEXT NOT NULL,
    body TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('sending','sent','unknown')),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(person_id,monday)
);
COMMIT;
