begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create function pg_temp.ki(t text) returns uuid language sql immutable as $$select md5('kids-proj-test-'||t)::uuid$$;
create function pg_temp.actor(t text) returns text language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.ki(t),'role','authenticated')::text,true)$$;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,created_at,updated_at)
select pg_temp.ki(x),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',x||'-kp@example.invalid',now(),now(),now() from unnest(array['owner','teacher','reception','other','teacher2','parent','stranger']) x;
insert into public.organizations(id,name,slug,status) values(pg_temp.ki('org'),'Kids K2 fictício','kids-kp-test','active'),(pg_temp.ki('foreign'),'Outro fictício','kids-kp-other','active');
insert into public.organization_units(id,organization_id,name,slug,unit_type) values(pg_temp.ki('unit'),pg_temp.ki('org'),'Sede fictícia K2','sede','headquarters'),(pg_temp.ki('otherunit'),pg_temp.ki('org'),'Filial fictícia','filial','campus'),(pg_temp.ki('foreignunit'),pg_temp.ki('foreign'),'Outra','outra','headquarters');
insert into public.organization_memberships(id,organization_id,user_id,role,status,default_unit_id)
select pg_temp.ki(x||'-membership'),pg_temp.ki('org'),pg_temp.ki(x),case when x='owner' then 'owner'::public.membership_role else 'member'::public.membership_role end,'active',pg_temp.ki('unit') from unnest(array['owner','teacher','reception','other','teacher2','parent','stranger']) x;
insert into public.membership_unit_access(membership_id,unit_id,access_level) select pg_temp.ki(x||'-membership'),pg_temp.ki('unit'),'read' from unnest(array['teacher','reception','teacher2']) x;
insert into public.people(id,organization_id,unit_id,full_name,birth_date,status,auth_user_id)
select pg_temp.ki(x||'-person'),pg_temp.ki('org'),pg_temp.ki('unit'),x||' pessoa fictícia',current_date-interval '35 years','active',pg_temp.ki(x) from unnest(array['owner','teacher','reception','teacher2']) x;
insert into public.people(id,organization_id,unit_id,full_name,birth_date,status) values
(pg_temp.ki('child'),pg_temp.ki('org'),pg_temp.ki('unit'),'Criança K2 fictícia',current_date-interval '7 years','active'),
(pg_temp.ki('child2'),pg_temp.ki('org'),pg_temp.ki('unit'),'Criança K2 segunda',current_date-interval '8 years','active'),
(pg_temp.ki('adult'),pg_temp.ki('org'),pg_temp.ki('unit'),'Adulto autorizado fictício',current_date-interval '38 years','active');
insert into private.kids_profiles(id,organization_id,unit_id,person_id,review_status,created_by) select pg_temp.ki(x||'-profile'),pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki(x),'approved',pg_temp.ki('owner') from unnest(array['child','child2']) x;
insert into private.kids_guardians(id,organization_id,unit_id,profile_id,person_id,relationship,verification_note,can_pickup,status,approved_by,approved_at,created_by) select pg_temp.ki(x||'-guardian'),pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki(x||'-profile'),pg_temp.ki('adult'),'Responsável','Conferido em teste fictício',true,'approved',pg_temp.ki('owner'),now(),pg_temp.ki('owner') from unnest(array['child','child2']) x;
insert into private.kids_care(profile_id,organization_id,unit_id,instructions,source) values(pg_temp.ki('child-profile'),pg_temp.ki('org'),pg_temp.ki('unit'),'Orientação K2 restrita fictícia','Responsável fictício');
create function pg_temp.op(a text,i text,v integer,d jsonb) returns jsonb language sql as $$select public.kids_operations_save(pg_temp.ki('org'),pg_temp.ki('unit'),extensions.gen_random_uuid(),a,pg_temp.ki(i),v,d)$$;
create function pg_temp.page(s text default 'session') returns jsonb language sql as $$select public.kids_operations_page(pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki(s),null,'','all')$$;
create function pg_temp.entry(child text default 'child',grp text default 'group') returns jsonb language sql as $$select jsonb_build_object('sessionId',pg_temp.ki('session'),'groupId',pg_temp.ki(grp),'profileId',pg_temp.ki(child||'-profile'),'guardianId',pg_temp.ki('adult'),'identityConfirmed',true,'receiptSecret',repeat('a',64))$$;
create function pg_temp.exit_data(code text default repeat('a',64)) returns jsonb language sql as $$select jsonb_build_object('guardianId',pg_temp.ki('adult'),'identityConfirmed',true,'receiptSecret',code)$$;
select ok(not has_function_privilege('anon','public.kids_operations_save(uuid,uuid,uuid,text,uuid,integer,jsonb)','execute'),'visitante não opera');
select ok(not has_function_privilege('service_role','private.kids_operations_save(uuid,uuid,uuid,text,uuid,integer,jsonb)','execute'),'serviço não pula operação');
select ok(not has_table_privilege('authenticated','private.kids_attendance','insert') and not has_table_privilege('authenticated','private.kids_custody_events','delete'),'presença e histórico sem acesso direto');
select ok((select bool_and(relrowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relkind='r' and c.relname like 'kids_%'),'RLS em todo Kids');
set local role authenticated;
select pg_temp.actor('owner');
select lives_ok($$select pg_temp.op('room','room',0,'{"name":"Sala A","location":"Térreo","capacity":1,"active":true}')$$,'cria sala');
select lives_ok($$select pg_temp.op('room','room2',0,'{"name":"Sala B","location":"Térreo","capacity":2,"active":true}')$$,'cria segunda sala');
select lives_ok($$select pg_temp.op('class','class',0,'{"name":"Crianças","minMonths":60,"maxMonths":143,"active":true}')$$,'cria turma');
select throws_ok($$select pg_temp.op('room','room',0,'{"name":"Sobrescrever","location":"","capacity":4,"active":true}')$$,'40001','kids_version_conflict','versão protege edição');
select lives_ok($$select pg_temp.op('session','session',0,jsonb_build_object('name','Encontro K2','startsAt',now()-interval '5 minutes','endsAt',now()+interval '2 hours'))$$,'cria sessão');
select throws_ok($$select pg_temp.op('sessionState','session',1,'{"status":"open"}')$$,'22023','kids_session_not_ready','sem salas não abre');
select lives_ok($$select pg_temp.op('group','group',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'roomId',pg_temp.ki('room'),'classId',pg_temp.ki('class'),'capacity',1,'minStaff',1))$$,'vincula sala');
select lives_ok($$select pg_temp.op('group','group2',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'roomId',pg_temp.ki('room2'),'classId',pg_temp.ki('class'),'capacity',2,'minStaff',1))$$,'vincula destino');
select throws_ok($$select pg_temp.op('sessionState','session',1,'{"status":"open"}')$$,'22023','kids_staff_insufficient','sem equipe não abre');
select throws_ok($$select pg_temp.op('assignment','bad-assignment',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'personId',pg_temp.ki('adult'),'groupId',pg_temp.ki('group'),'role','teacher','canCare',true,'active',true))$$,'22023','kids_staff_identity_required','não escala adulto sem conta vinculada');
select lives_ok($$select pg_temp.op('assignment','teacher-assignment',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'personId',pg_temp.ki('teacher-person'),'groupId',pg_temp.ki('group'),'role','teacher','canCare',false,'active',true))$$,'escala professor');
select throws_ok($$select pg_temp.op('assignment','duplicate-assignment',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'personId',pg_temp.ki('teacher-person'),'groupId',pg_temp.ki('group2'),'role','teacher','canCare',false,'active',true))$$,'40001','kids_staff_overlap','não conta pessoa em duas salas');
select lives_ok($$select pg_temp.op('assignment','teacher2-assignment',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'personId',pg_temp.ki('teacher2-person'),'groupId',pg_temp.ki('group2'),'role','teacher','canCare',true,'active',true))$$,'escala destino');
select lives_ok($$select pg_temp.op('assignment','reception-assignment',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'personId',pg_temp.ki('reception-person'),'groupId',null,'role','reception','canCare',false,'active',true))$$,'escala recepção');
select lives_ok($$select pg_temp.op('sessionState','session',1,'{"status":"open"}')$$,'abre sessão equipada');
select is(pg_temp.page()->'groups'->0->>'occupied','0','sala começa vazia');
select throws_ok($$select pg_temp.op('room','room',1,'{"name":"Alterar aberta","location":"","capacity":2,"active":true}')$$,'40001','kids_room_in_use','não muda sala em uso');
select throws_ok($$select pg_temp.op('checkin','attendance',0,pg_temp.entry()||'{"identityConfirmed":false}')$$,'42501','kids_guardian_required','exige conferência presencial');
select lives_ok($$select public.kids_operations_save(pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki('entry-request'),'checkin',pg_temp.ki('attendance'),0,pg_temp.entry())$$,'entrada confirmada');
select lives_ok($$select public.kids_operations_save(pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki('entry-request'),'checkin',pg_temp.ki('attendance'),0,pg_temp.entry())$$,'retry não duplica entrada');

reset role;
update public.people set auth_user_id=pg_temp.ki('parent') where id=pg_temp.ki('adult');
set local role authenticated;
create function pg_temp.call(r text,id text default 'call1',att text default 'attendance') returns jsonb language sql as $$select public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'call',jsonb_build_object('id',pg_temp.ki(id),'attendance',pg_temp.ki(att),'reason',r,'message','Sala A'))$$;
select is((public.kids_operations_page(pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki('session'),null,'','all')->'items'->0->>'tag'),'1','primeira entrada recebe nº 1');
select ok(not has_function_privilege('anon','public.kids_projector(uuid,uuid,text,jsonb)','execute'),'visitante não configura telão');
select pg_temp.actor('teacher');
select throws_ok($$select public.kids_projector(pg_temp.ki('org'),pg_temp.ki('unit'),'save','{"enabled":true,"apiKey":"k","token":"t"}')$$,'42501','kids_access_denied','professor não configura telão');
select is(pg_temp.call('diaper')->>'ok','true','chama sem telão configurado');
reset role;
select is((select count(*)::int from private.kids_projector_log),0,'sem telão nada é enviado');
set local role authenticated;
select pg_temp.actor('owner');
select throws_ok($$select public.kids_projector(pg_temp.ki('org'),pg_temp.ki('unit'),'save','{"enabled":true}')$$,'22023','kids_projector_missing','ligar exige chave e token');
select is(public.kids_projector(pg_temp.ki('org'),pg_temp.ki('unit'),'save','{"enabled":true,"apiKey":"CHAVE-SECRETA","token":"TOKEN-SECRETO"}')->>'configured','true','coordenação salva telão');
select ok(public.kids_projector(pg_temp.ki('org'),pg_temp.ki('unit'),'get')::text !~ 'SECRET','segredos nunca voltam');
select is(public.kids_projector(pg_temp.ki('org'),pg_temp.ki('unit'),'test')->>'ok','true','teste do telão envia');
select is(public.kids_projector(pg_temp.ki('org'),pg_temp.ki('unit'),'save','{"enabled":true,"token":"NOVO"}')->>'configured','true','trocar só o token mantém a chave');
reset role;
select is((select decrypted_secret::jsonb->>'apiKey' from vault.decrypted_secrets d join private.kids_projectors p on p.secret_id=d.id),'CHAVE-SECRETA','chave mantida no cofre');
-- Segunda criança entra: nº 2.
set local role authenticated;
select pg_temp.actor('reception');
select lives_ok($$select public.kids_operations_save(pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki('entry2-request'),'checkin',pg_temp.ki('attendance2'),0,pg_temp.entry('child2','group2'))$$,'segunda entrada');
reset role;
select is((select tag_number from private.kids_attendance where id=pg_temp.ki('attendance2')),2,'segunda entrada recebe nº 2');
set local role authenticated;
select pg_temp.actor('teacher2');
select is(public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'list',jsonb_build_object('session',pg_temp.ki('session')))->>'projector','true','equipe sabe que há telão');
select is(public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'list',jsonb_build_object('session',pg_temp.ki('session')))->'tags'->>pg_temp.ki('attendance2')::text,'2','lista traz número da etiqueta');
select is(pg_temp.call('pickup','call2','attendance2')->>'ok','true','chama com telão');
reset role;
select is((select count(*)::int from private.kids_projector_log where action='alert' and call_id=pg_temp.ki('call2')),1,'alerta enviado ao telão');
select is((select count(*)::int from private.kids_projector_log where action='test'),1,'teste registrado');
set local role authenticated;
select pg_temp.actor('parent');
select is(public.member_kids_present(pg_temp.ki('org'))->'items'->1->>'tag','2','responsável vê o número');
select is(public.member_kids_present(pg_temp.ki('org'))->'items'->1->>'room','Sala B','responsável vê a sala');
select lives_ok($$select public.member_kids_call(pg_temp.ki('org'),'answer',pg_temp.ki('call2'),'coming')$$,'responsável responde');
select pg_temp.actor('stranger');
select is(jsonb_array_length(public.member_kids_present(pg_temp.ki('org'))->'items'),0,'outra conta não vê números');
reset role;
select is((select count(*)::int from private.kids_projector_log where action='hide' and call_id=pg_temp.ki('call2')),1,'resposta tira o aviso do telão');
-- Dois chamados no telão: responder o primeiro volta a mostrar o segundo em vez de apagar.
update private.kids_guardian_calls set created_at=now()-interval '5 minutes' where id=pg_temp.ki('call1');
set local role authenticated;
select pg_temp.actor('teacher');
select is(pg_temp.call('pickup','call3','attendance')->>'ok','true','chama a primeira criança de novo');
select pg_temp.actor('teacher2');
select is(pg_temp.call('health','call4','attendance2')->>'ok','true','chama a segunda criança');
select pg_temp.actor('parent');
select lives_ok($$select public.member_kids_call(pg_temp.ki('org'),'answer',pg_temp.ki('call3'),'coming')$$,'responde o primeiro chamado');
reset role;
select is((select count(*)::int from private.kids_projector_log where action='hide' and call_id=pg_temp.ki('call3')),0,'não apaga o chamado que ainda está no telão');
select is((select count(*)::int from private.kids_projector_log where action='alert' and call_id=pg_temp.ki('call4')),2,'mostra de novo o outro chamado');
-- Resultado do telão: o "ok" do Holyrics só vale quando o computador também confirmou.
select is(private.kids_projector_state(200,b,1),e,e||': '||left(b,60)) from (values
('{"status":"error","error":{"code":403,"key":"invalid_api_key","message":"Invalid API Key"}}','key'),
('{"status":"error","error":{"code":9,"key":"device_disconnected","message":"Device disconnected"}}','offline'),
('{"status":"ok","response_status":"timeout"}','offline'),
('{"status":"ok","response_status":"ok","response":{"status":"error","error":"invalid token"}}','token'),
('{"status":"ok","response_status":"ok","response":{"status":"ok"}}','ok')) x(b,e);
select is(private.kids_projector_state(null,null,1),'waiting','sem resposta ainda');
update private.kids_projector_log set status_code=200,response='{"status":"error","error":{"code":403,"key":"invalid_api_key"}}',request_id=1 where call_id=pg_temp.ki('call4');
update private.kids_projectors set updated_at=now()-interval '1 minute';
set local role authenticated;
select pg_temp.actor('teacher2');
create function pg_temp.calls() returns jsonb language sql as $$select public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'list',jsonb_build_object('session',pg_temp.ki('session')))$$;
select is((select x->>'screen' from jsonb_array_elements(pg_temp.calls()->'items') x where x->>'id'=pg_temp.ki('call4')::text),'key','chamado mostra que o telão recusou');
select is(pg_temp.calls()->>'projectorState','key','equipe sabe antes de chamar que o telão está com problema');
select is(public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'contacts',jsonb_build_object('attendance',pg_temp.ki('attendance2')))->'items'->0->>'name','Adulto autorizado fictício','sala vê o responsável autorizado');
select throws_ok($$select public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'contacts',jsonb_build_object('attendance',pg_temp.ki('attendance')))$$,'42501','kids_access_denied','sala não vê telefone de criança de outra sala');
select pg_temp.actor('stranger');
select throws_ok($$select public.kids_call(pg_temp.ki('org'),pg_temp.ki('unit'),'contacts',jsonb_build_object('attendance',pg_temp.ki('attendance2')))$$,'42501','kids_access_denied','quem não é da equipe não vê telefone');
reset role;
select is((select count(*)::int from public.audit_logs where action='kids.guardian_contacts_viewed' and entity_id=pg_temp.ki('attendance2')::text),1,'consulta de contato fica registrada');
select * from finish();
rollback;
