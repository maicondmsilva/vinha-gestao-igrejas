begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create function pg_temp.ki(t text) returns uuid language sql immutable as $$select md5('kids-lite-test-'||t)::uuid$$;
create function pg_temp.actor(t text) returns text language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.ki(t),'role','authenticated')::text,true)$$;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,created_at,updated_at)
select pg_temp.ki(x),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',x||'-lite@example.invalid',now(),now(),now() from unnest(array['owner','teacher','reception','other','teacher2']) x;
insert into public.organizations(id,name,slug,status) values(pg_temp.ki('org'),'Kids K2 fictício','kids-lite-test','active'),(pg_temp.ki('foreign'),'Outro fictício','kids-lite-other','active');
insert into public.organization_units(id,organization_id,name,slug,unit_type) values(pg_temp.ki('unit'),pg_temp.ki('org'),'Sede fictícia K2','sede','headquarters'),(pg_temp.ki('otherunit'),pg_temp.ki('org'),'Filial fictícia','filial','campus'),(pg_temp.ki('foreignunit'),pg_temp.ki('foreign'),'Outra','outra','headquarters');
insert into public.organization_memberships(id,organization_id,user_id,role,status,default_unit_id)
select pg_temp.ki(x||'-membership'),pg_temp.ki('org'),pg_temp.ki(x),case when x='owner' then 'owner'::public.membership_role else 'member'::public.membership_role end,'active',pg_temp.ki('unit') from unnest(array['owner','teacher','reception','other','teacher2']) x;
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
create function pg_temp.quick(d jsonb) returns jsonb language sql as $$select public.kids_quick_child(pg_temp.ki('org'),pg_temp.ki('unit'),extensions.gen_random_uuid(),d)$$;
create function pg_temp.newchild(n text default 'Visitante Pequena') returns jsonb language sql as $$select jsonb_build_object('childName',n,'birthDate',(current_date-interval '3 years')::date,'guardianName','Mãe Visitante','phone','(16) 99999-0000','relationship','Mãe','care','Alergia fictícia')$$;
select ok(not has_function_privilege('anon','public.kids_quick_child(uuid,uuid,uuid,jsonb)','execute'),'visitante não usa o cadastro rápido');
set local role authenticated;
select pg_temp.actor('owner');
select lives_ok($$select pg_temp.op('room','room',0,'{"name":"Sala A","location":"","capacity":5,"active":true}')$$,'sala');
select lives_ok($$select pg_temp.op('room','room2',0,'{"name":"Sala B","location":"","capacity":5,"active":true}')$$,'sala B');
select lives_ok($$select pg_temp.op('class','class',0,'{"name":"Bebês","minMonths":0,"maxMonths":23,"active":true}')$$,'turma de outra idade');
select lives_ok($$select pg_temp.op('session','session',0,jsonb_build_object('name','Culto','startsAt',now()+interval '5 hours','endsAt',now()+interval '7 hours'))$$,'sessão de mais tarde');
select lives_ok($$select pg_temp.op('group','group',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'roomId',pg_temp.ki('room'),'classId',pg_temp.ki('class'),'capacity',5,'minStaff',3))$$,'sala na sessão');
select lives_ok($$select pg_temp.op('assignment','ra',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'personId',pg_temp.ki('reception-person'),'groupId',null,'role','reception','canCare',false,'active',true))$$,'recepção escalada');
select pg_temp.actor('reception');
select lives_ok($$select pg_temp.op('sessionState','session',1,'{"status":"open"}')$$,'recepção abre antes, sem equipe mínima');
select throws_ok($$select pg_temp.op('sessionState','session',2,'{"status":"closed"}')$$,'42501','kids_access_denied','recepção não encerra');
select pg_temp.actor('owner');
select lives_ok($$select pg_temp.op('group','group2',0,jsonb_build_object('sessionId',pg_temp.ki('session'),'roomId',pg_temp.ki('room2'),'classId',pg_temp.ki('class'),'capacity',5,'minStaff',1))$$,'inclui sala com a sessão aberta');
select lives_ok($$select pg_temp.op('room','room',1,'{"name":"Sala Azul","location":"","capacity":6,"active":true}')$$,'edita sala durante a sessão');
select pg_temp.actor('reception');
select lives_ok($$select pg_temp.op('checkin','a1',0,pg_temp.entry())$$,'entra fora da idade da turma e sem equipe mínima');
-- Cadastro rápido.
select is(pg_temp.quick(pg_temp.newchild())->>'temporary','false','criança nova e mãe em um passo');
select throws_ok($$select pg_temp.quick(pg_temp.newchild())$$,'23505','kids_possible_duplicate','mesma criança não duplica');
select throws_ok($$select pg_temp.quick(pg_temp.newchild('Outra')||'{"phone":"123"}')$$,'22023','kids_phone_required','telefone com DDD');
select throws_ok($$select pg_temp.quick(pg_temp.newchild('Outra')||'{"birthDate":"1980-01-01"}')$$,'22023','kids_invalid','adulto não é criança');
select is(jsonb_array_length(public.kids_admission_choices(pg_temp.ki('org'),pg_temp.ki('unit'),pg_temp.ki('session'),'Visitante Pequena')->'items'->0->'guardians'),1,'já aparece na busca com a mãe');
select is(pg_temp.quick(jsonb_build_object('profileId',pg_temp.ki('child2-profile'),'guardianName','Tia Fictícia','phone','16988880000','relationship','Tia ou tio'))->>'temporary','true','outro adulto de criança já cadastrada vale só no dia');
select throws_ok($$select pg_temp.quick(jsonb_build_object('profileId',pg_temp.ki('child-profile'),'guardianName','Estranho Fictício','phone','16977770000','relationship','Responsável'))$$,'42501','kids_supervision_required','recepção não inclui adulto para criança que já está na sala');
-- Um QR só: o comprovante também abre a saída.
select is(public.kids_pass(pg_temp.ki('org'),pg_temp.ki('unit'),repeat('a',64))->'attendance'->>'guardian',pg_temp.ki('adult')::text,'comprovante lido traz a criança e quem trouxe');
select is(public.kids_pass(pg_temp.ki('org'),pg_temp.ki('unit'),repeat('9',64))->>'found','false','código desconhecido não revela nada');
-- Saída sem comprovante: só com adulto autorizado e registrada.
select throws_ok($$select pg_temp.op('checkout','a1',1,jsonb_build_object('guardianId',pg_temp.ki('owner-person'),'identityConfirmed',true,'withoutReceipt',true))$$,'42501','kids_guardian_required','sem autorização não sai');
select throws_ok($$select pg_temp.op('checkout','a1',1,jsonb_build_object('guardianId',pg_temp.ki('adult'),'identityConfirmed',false,'withoutReceipt',true))$$,'42501','kids_guardian_required','sem conferência não sai');
select lives_ok($$select pg_temp.op('checkout','a1',1,jsonb_build_object('guardianId',pg_temp.ki('adult'),'identityConfirmed',true,'withoutReceipt',true))$$,'sai sem comprovante com adulto autorizado');
select lives_ok($$select pg_temp.op('checkin','a2',0,pg_temp.entry('child2')||jsonb_build_object('receiptSecret',repeat('b',64)))$$,'segunda criança');
select lives_ok($$select pg_temp.op('transfer','a2',1,jsonb_build_object('targetGroupId',pg_temp.ki('group2')))$$,'troca de sala sem motivo');
select pg_temp.actor('teacher');
select throws_ok($$select pg_temp.quick(pg_temp.newchild('Terceira'))$$,'42501','kids_access_denied','quem não recebe crianças não cadastra');
select pg_temp.actor('owner');
select throws_ok($$select pg_temp.op('sessionState','session',2,'{"status":"closed"}')$$,'40001','kids_children_present','avisa que há criança sem saída');
select lives_ok($$select pg_temp.op('sessionState','session',2,'{"status":"closed","releasePresent":true}')$$,'encerra dando saída a todas');
reset role;
select is((select details->>'withoutReceipt' from private.kids_custody_events where attendance_id=pg_temp.ki('a1') and action='checkout'),'true','histórico guarda a saída sem comprovante');
select is((select details->>'closedWithSession' from private.kids_custody_events where attendance_id=pg_temp.ki('a2') and action='checkout'),'true','histórico guarda a saída não conferida');
select is((select sum(occupied)::int from private.kids_session_rooms where session_id=pg_temp.ki('session')),0,'vagas liberadas');
select is((select instructions from private.kids_care c join private.kids_profiles k on k.id=c.profile_id join public.people p on p.id=k.person_id where p.full_name='Visitante Pequena' and p.organization_id=pg_temp.ki('org')),'Alergia fictícia','cuidado informado na porta');
-- Sessão esquecida aberta encerra sozinha.
update private.kids_sessions set status='open',starts_at=now()-interval '7 days',ends_at=now()-interval '7 days'+interval '2 hours' where id=pg_temp.ki('session');
select private.kids_series_autoopen();
select is((select status from private.kids_sessions where id=pg_temp.ki('session')),'closed','sessão antiga encerra sozinha');
select * from finish();
rollback;
