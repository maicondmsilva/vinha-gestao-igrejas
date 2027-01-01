-- Entrada com e sem internet e etiqueta do Kids (dados sintéticos, desfeitos no fim).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create function pg_temp.fi(t text) returns uuid language sql immutable as $$select md5('event-entry-test-'||t)::uuid$$;
create function pg_temp.actor(t text) returns text language sql as $$select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.fi(t),'role','authenticated')::text,true)$$;
create function pg_temp.h(t text) returns text language sql immutable as $$select encode(extensions.digest(pg_temp.fi(t)::text,'sha256'),'hex')$$;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,created_at,updated_at) select pg_temp.fi(t),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',t||'-entry@example.invalid',now(),now(),now() from unnest(array['owner','member'])t;
insert into public.organizations(id,name,slug,status) values(pg_temp.fi('org'),'Entrada fictícia','event-entry-test','active');
insert into public.organization_units(id,organization_id,name,slug,unit_type) values(pg_temp.fi('a'),pg_temp.fi('org'),'Sede fictícia','a','headquarters');
insert into public.organization_memberships(id,organization_id,user_id,default_unit_id,role,status) select pg_temp.fi(t||'-m'),pg_temp.fi('org'),pg_temp.fi(t),pg_temp.fi('a'),(case when t='owner' then 'owner' else 'member' end)::public.membership_role,'active' from unnest(array['owner','member'])t;
insert into public.people(id,organization_id,unit_id,auth_user_id,full_name,status,birth_date) select pg_temp.fi(t||'-p'),pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi(t),t||' fictício','active',current_date-interval '35 years' from unnest(array['owner','member'])t;
insert into private.church_app_events(id,organization_id,unit_id,title,kind,starts_at,ends_at,capacity,status) values
 (pg_temp.fi('e'),pg_temp.fi('org'),pg_temp.fi('a'),'Evento fictício','event',now()-interval '1 hour',now()+interval '2 hours',10,'published'),
 (pg_temp.fi('late'),pg_temp.fi('org'),pg_temp.fi('a'),'Evento futuro','event',now()+interval '5 days',now()+interval '6 days',10,'published');
insert into private.church_app_registrations(id,organization_id,unit_id,event_id,user_id,person_id,name,status,code) values
 (pg_temp.fi('r1'),pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('e'),pg_temp.fi('owner'),pg_temp.fi('owner-p'),'Ana Fictícia','confirmed',pg_temp.fi('c1')),
 (pg_temp.fi('r2'),pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('e'),pg_temp.fi('member'),pg_temp.fi('member-p'),'Beto Fictício','confirmed',pg_temp.fi('c2')),
 (pg_temp.fi('r3'),pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('late'),pg_temp.fi('member'),pg_temp.fi('member-p'),'Beto Fictício','confirmed',pg_temp.fi('c3'));
create function pg_temp.scan(ev text,id text,c text,off_ boolean default true,at_ timestamptz default now()-interval '5 minutes') returns text language sql as $$
 select public.event_entry(pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi(ev),'sync',jsonb_build_object('entries',jsonb_build_array(jsonb_build_object('id',pg_temp.fi(id),'h',pg_temp.h(c),'at',at_,'offline',off_))))->'items'->0->>'result'$$;
set local role authenticated;
select pg_temp.actor('member');
select throws_ok($$select public.event_entry(pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('e'),'list')$$,'42501',null,'membro sem permissão não baixa a lista');
select pg_temp.actor('owner');
select is(jsonb_array_length(public.event_entry(pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('e'),'list')->'items'),2,'lista traz os dois confirmados');
select ok(public.event_entry(pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('e'),'list')::text not like '%'||pg_temp.fi('c1')||'%','lista não traz o código do QR');
select is(pg_temp.scan('e','s1','c1'),'ok','leitura sem internet é aceita');
select is(pg_temp.scan('e','s1','c1'),'ok','reenviar a mesma leitura não vira duplicidade');
select is(pg_temp.scan('e','s2','c1'),'already','outro aparelho com o mesmo QR é avisado');
select is(pg_temp.scan('e','s3','c2',false),'ok','leitura com internet usa o mesmo caminho');
select is(pg_temp.scan('e','s4','nada'),'invalid','código desconhecido é recusado');
select is(pg_temp.scan('late','s5','c3'),'closed','fora do horário não entra');
select throws_ok($$select pg_temp.scan('e','s1','c2')$$,'22023',null,'a mesma leitura não troca de ingresso');
select throws_ok($$select public.kids_label(pg_temp.fi('org'),pg_temp.fi('a'),pg_temp.fi('x'))$$,'42501',null,'etiqueta de entrada inexistente é negada');
reset role;
select ok((select checked_in_at<now()-interval '4 minutes' from private.church_app_registrations where id=pg_temp.fi('r1')),'guarda o horário real da leitura');
select is((select count(*)::int from private.event_entry_scans where event_id=pg_temp.fi('e')),3,'uma linha por leitura confirmada');
select ok(not has_function_privilege('anon','public.event_entry(uuid,uuid,uuid,text,jsonb)','execute') and not has_function_privilege('anon','public.kids_label(uuid,uuid,uuid)','execute'),'visitante não chama as funções');
select * from finish();
rollback;
