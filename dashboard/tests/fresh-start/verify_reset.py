import importlib.util,json,sqlite3
from pathlib import Path
root=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('reset',root/'reset_fresh_start.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
checks=[]
def connection():
 c=sqlite3.connect(':memory:')
 for f in sorted((root/'migrations').glob('*.sql')):c.executescript(f.read_text())
 return c
def insert(c,node,id,source='physical',anomaly=False,ts=1000):
 c.execute('INSERT INTO telemetry(origin_node_id,message_id,ts,received_at_ms,source_type,values_json,link_json)VALUES(?,?,?,?,?,?,?)',(node,id,ts,ts+300,source,json.dumps({'lux_ambient':0,'battery_current':-0.31,'sensor_temperature_2':'NA','anomaly_detected':anomaly}),'{}'))
for keep_new in (False,True):
 c=connection()
 insert(c,'AURORA-PJUTS-01','old-real',anomaly=True)
 insert(c,'AURORA-DEMO-ESP32','old-demo','simulated')
 insert(c,'AURORA-PJUTS-02','old-other')
 boundary=c.execute('SELECT MAX(id) FROM telemetry').fetchone()[0]
 backup='\n'.join(c.iterdump())
 if keep_new:insert(c,'AURORA-PJUTS-01','new-real',ts=2000)
 c.executescript(module.sql_for_reset(boundary))
 assert c.execute('SELECT origin_node_id,area_code,total_messages,anomaly_events,latest_message_id FROM node_state').fetchall()==[('AURORA-PJUTS-01','Yogyakarta',int(keep_new),0,'new-real' if keep_new else None)]
 assert c.execute('SELECT COUNT(*) FROM telemetry').fetchone()[0]==int(keep_new)
 restored=sqlite3.connect(':memory:');restored.executescript(backup)
 assert restored.execute('SELECT COUNT(*) FROM telemetry').fetchone()[0]==3
 assert restored.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
 checks.append({'name':'reset preserves concurrent new physical record' if keep_new else 'complete historical reset leaves one empty node','passed':True})
 insert(c,'AURORA-PJUTS-01','after-reset',anomaly=True,ts=3000)
 assert c.execute('SELECT total_messages,anomaly_events,latest_message_id FROM node_state').fetchone()==(int(keep_new)+1,1,'after-reset')
 checks.append({'name':'insert trigger still updates registry after reset ('+str(keep_new)+')','passed':True})
 c.close();restored.close()
try:module.sql_for_reset(-1);raise AssertionError('negative boundary accepted')
except ValueError:checks.append({'name':'invalid reset boundary rejected','passed':True})
(root/'evidence/fresh-start-reset-checks.json').write_text(json.dumps({'scope':'Disposable SQLite host only; no remote mutation', 'checks':checks},indent=2)+'\n')
print('Reset/restore checks passed:',len(checks))
