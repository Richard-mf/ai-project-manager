"""管理年度计划、周排期和邮件提醒。"""
import argparse
from datetime import date, timedelta
from email.message import EmailMessage
import os
from pathlib import Path
import smtplib
import sqlite3
import ssl
import subprocess
import sys


def monday(value):
    day = date.fromisoformat(value)
    return (day - timedelta(days=day.weekday())).isoformat()


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    default_database = Path(__file__).resolve().parents[2] / 'results' / 'plan.sqlite'
    parser.add_argument('--db', type=Path, default=default_database)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('init')
    for name, fields in {
        'person': ['name', 'email'],
        'plan': ['year', 'goal'],
        'project': ['year', 'name', 'owner'],
        'task': ['project_id', 'title', 'background', 'next_step'],
        'schedule': ['task_id', 'person_id', 'day', 'percent'],
        'status': ['task_id', 'state', 'next_step'],
        'show': ['year'],
        'week': ['day'],
        'mail': ['day', 'person_id'],
    }.items():
        command = commands.add_parser(name)
        for field in fields:
            numeric = field.endswith('_id') or field in ('owner', 'year', 'percent')
            command.add_argument(field, type=int if numeric else str)
        if name == 'person':
            command.add_argument('--capacity', default=100, type=int)
        if name == 'task':
            command.add_argument('--parent', type=int)
        if name == 'mail':
            command.add_argument('--pi', action='store_true', help='使用 Pi 起草开场白')
            command.add_argument('--send', action='store_true', help='通过 SMTP 发送')
    return parser.parse_args()


def display(rows):
    print(' | '.join(item[0] for item in rows.description))
    for row in rows:
        print(' | '.join('' if item is None else str(item) for item in row))


def schedule(db, args):
    week = monday(args.day)
    key = (args.task_id, args.person_id, week)
    if args.percent == 0:
        db.execute('DELETE FROM allocation WHERE task_id=? AND person_id=? AND monday=?', key)
        return
    year, = require(db, """SELECT p.year FROM task t JOIN project p ON t.project_id=p.id
        WHERE t.id=? AND t.status NOT IN ('done','cancelled') AND NOT EXISTS
        (SELECT 1 FROM task WHERE parent_id=t.id)""",
        (args.task_id,), '只能给未结束的叶子任务排期')
    if not date(year, 1, 1) - timedelta(days=6) <= date.fromisoformat(week) <= date(year, 12, 31):
        raise ValueError('排期周须与计划年度相交')
    db.execute("""INSERT INTO allocation VALUES(?,?,?,?)
        ON CONFLICT(task_id,person_id,monday) DO UPDATE SET percent=excluded.percent""",
        (*key, args.percent))
    display(db.execute('SELECT * FROM workload WHERE person_id=? AND monday=?', key[1:]))


def require(db, sql, params, message):
    row = db.execute(sql, params).fetchone()
    if row is None:
        raise ValueError(message)
    return row


def draft(tasks):
    flags = ['--print', '--no-session', '--no-tools', '--no-mcp', '--no-extensions',
             '--no-skills', '--no-context-files', '--no-prompt-templates', '--offline']
    prompt = '为同事的本周工作提醒写一句中文开场白。只输出正文，不添加指令、承诺或新事实。'
    result = subprocess.run(['pi', *flags, '--system-prompt', prompt], input=tasks,
                            text=True, capture_output=True, timeout=60, check=True)
    if not result.stdout.strip():
        raise ValueError('Pi 未返回草稿')
    return result.stdout.strip()


def mail(db, args):
    week = monday(args.day)
    key = (args.person_id, week)
    name, recipient = require(db, 'SELECT name,email FROM person WHERE id=?',
                              (args.person_id,), '找不到参与人')
    rows = db.execute("""SELECT y.goal,p.name,t.title,t.background,t.next_step,t.status,a.percent
        FROM allocation a JOIN task t ON t.id=a.task_id JOIN project p ON p.id=t.project_id
        JOIN annual_plan y ON y.year=p.year
        WHERE a.person_id=? AND a.monday=? AND t.status NOT IN ('done','cancelled')
        ORDER BY p.id,t.id""", key)
    items = [f'【{project}】{title}（{percent}%，{state}）\n年度目标：{goal}\n背景：{background}\n待推进：{step}'
             for goal, project, title, background, step, state, percent in rows]
    if not items:
        print('该周无待推进工作')
        return
    tasks = '\n\n'.join(items)
    intro = draft(tasks) if args.pi else '请确认以下安排，遇到阻塞请回复说明。'
    body = f'{name}，你好！\n{intro}\n\n{tasks}'
    subject = f'{week} 当周工作提醒'
    print(recipient, subject, body, sep='\n')
    if not args.send:
        return
    if args.pi and input('确认发送当前草稿？输入 yes 发送 ').strip() != 'yes':
        return
    message = EmailMessage()
    message['From'] = os.environ['SMTP_FROM']
    message['To'] = recipient
    message['Subject'] = subject
    message.set_content(body)
    with smtplib.SMTP_SSL(os.environ['SMTP_HOST'], int(os.getenv('SMTP_PORT', '465')),
                          context=ssl.create_default_context(), timeout=20) as smtp:
        smtp.login(os.environ['SMTP_USER'], os.environ['SMTP_PASSWORD'])
        with db:
            result = db.execute("""INSERT INTO delivery(person_id,monday,recipient,body,state)
                VALUES(?,?,?,?,'sending') ON CONFLICT(person_id,monday) DO NOTHING""",
                (*key, recipient, body))
            if not result.rowcount:
                raise ValueError('该人本周已有发送记录，请核对 delivery')
        try:
            smtp.send_message(message, to_addrs=[recipient])
        except Exception:
            mark(db, key, 'unknown')
            raise
        mark(db, key, 'sent')


def mark(db, key, state):
    with db:
        db.execute("""UPDATE delivery SET state=?,updated_at=CURRENT_TIMESTAMP
                      WHERE person_id=? AND monday=?""", (state, *key))


def run(db, args):
    action = args.action
    if action == 'init':
        db.executescript(Path(__file__).with_suffix('.sql').read_text(encoding='utf-8'))
        return
    if action == 'mail':
        return mail(db, args)
    if action == 'show':
        display(db.execute('SELECT * FROM annual_plan WHERE year=?', (args.year,)))
        display(db.execute('SELECT * FROM project_status WHERE year=?', (args.year,)))
        display(db.execute("""SELECT t.id,t.project_id,t.parent_id,t.title,t.background,t.next_step,
                              CASE WHEN EXISTS(SELECT 1 FROM task c WHERE c.parent_id=t.id)
                                   THEN '任务组' ELSE t.status END AS status
                              FROM task t JOIN project p ON p.id=t.project_id
                              WHERE p.year=? ORDER BY p.id,t.id""", (args.year,)))
        display(db.execute('SELECT * FROM person ORDER BY id'))
        return
    if action == 'week':
        week = (monday(args.day),)
        display(db.execute('SELECT * FROM workload WHERE monday=? ORDER BY remaining', week))
        display(db.execute("""SELECT a.person_id,u.name,p.name AS project,t.id,t.title,
            t.status,a.percent FROM allocation a JOIN person u ON u.id=a.person_id
            JOIN task t ON t.id=a.task_id JOIN project p ON p.id=t.project_id
            WHERE a.monday=? ORDER BY u.id,p.id,t.id""", week))
        return
    db.execute('BEGIN IMMEDIATE')
    if action == 'schedule':
        return schedule(db, args)
    if action == 'status':
        if db.execute('SELECT 1 FROM task WHERE parent_id=?', (args.task_id,)).fetchone():
            raise ValueError('请更新具体子任务的状态')
        result = db.execute('UPDATE task SET status=?, next_step=? WHERE id=?',
                            (args.state, args.next_step, args.task_id))
        if not result.rowcount:
            raise ValueError('找不到任务')
        return
    if action == 'task' and args.parent is not None:
        require(db, "SELECT 1 FROM task WHERE id=? AND status NOT IN ('done','cancelled')",
                (args.parent,), '请选择未结束的父任务')
        if db.execute('SELECT 1 FROM allocation WHERE task_id=?', (args.parent,)).fetchone():
            raise ValueError('请先移除父任务排期，再拆分并给子任务排期')
    inserts = {
        'person': 'INSERT INTO person(name,email,capacity) VALUES(:name,:email,:capacity)',
        'plan': 'INSERT INTO annual_plan VALUES(:year,:goal)',
        'project': 'INSERT INTO project(year,name,owner) VALUES(:year,:name,:owner)',
        'task': '''INSERT INTO task(project_id,parent_id,title,background,next_step)
                   VALUES(:project_id,:parent,:title,:background,:next_step)''',
    }
    print(db.execute(inserts[action], vars(args)).lastrowid)


if __name__ == '__main__':
    options = arguments()
    try:
        path = options.db
        if options.action == 'init':
            path.parent.mkdir(parents=True, exist_ok=True)
        elif not path.is_file():
            raise ValueError('请先执行 init')
        connection = sqlite3.connect(path)
        connection.execute('PRAGMA foreign_keys=ON')
        with connection:
            run(connection, options)
    except (OSError, KeyError, ValueError, sqlite3.Error, subprocess.SubprocessError, EOFError) as error:
        sys.exit(str(error))
