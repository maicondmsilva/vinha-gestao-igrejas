-- Kids: o chamado do responsável mostra o resultado em cada canal e a equipe da sala pode falar direto com a família.

-- O Holyrics responde "status: ok" assim que recebe o pedido; o resultado de verdade vem do computador do telão, dentro de "response".
create function private.kids_projector_state(p_code integer,p_body text,p_request bigint) returns text
language plpgsql immutable set search_path='' as $$
declare j jsonb;
begin
 if p_request is null then return 'not_sent';end if;
 if p_code is null then return 'waiting';end if;
 if p_code=0 then return 'network';end if;
 begin j:=p_body::jsonb;exception when others then j:=null;end;
 if j is null or jsonb_typeof(j)<>'object' then
  return case when p_code in(401,403) then 'key' when p_code=200 and coalesce(p_body,'') ~* '^\s*\{\s*"status"\s*:\s*"ok"' and p_body !~* 'timeout|"error"' then 'ok' else 'error' end;
 end if;
 if j->>'status' is distinct from 'ok' then
  return case when j->'error'->>'key'='invalid_api_key' or p_code in(401,403) then 'key' when j->'error'->>'key'='device_disconnected' then 'offline'
   when j->>'error' ~* 'token|permiss' then 'token' else 'error' end;
 end if;
 if j->>'response_status'='timeout' then return 'offline';end if;
 if j->'response'->>'status'='error' then return case when j->'response'->>'error' ~* 'token|permiss|unauthor' then 'token' else 'error' end;end if;
 return 'ok';
end $$;
revoke all on function private.kids_projector_state(integer,text,bigint) from public,anon,authenticated;

-- Guarda as respostas que já chegaram: o servidor de envio as apaga em poucas horas.
create function private.kids_projector_collect(p_unit uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if to_regclass('net._http_response') is null then return;end if;
 execute 'update private.kids_projector_log l set status_code=coalesce(r.status_code,0),response=left(coalesce(r.content,r.error_msg),500) from net._http_response r
  where r.id=l.request_id and l.unit_id=$1 and l.status_code is null and l.created_at>now()-interval ''12 hours'' and (r.status_code is not null or r.error_msg is not null)' using p_unit;
end $$;
revoke all on function private.kids_projector_collect(uuid) from public,anon,authenticated;

create or replace function private.kids_projector_last(p_org uuid,p_unit uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l private.kids_projector_log;
begin
 perform private.kids_projector_collect(p_unit);
 select * into l from private.kids_projector_log where organization_id=p_org and unit_id=p_unit order by id desc limit 1;
 if l.id is null then return jsonb_build_object('state','none');end if;
 return jsonb_build_object('state',private.kids_projector_state(l.status_code,l.response,l.request_id),'code',l.status_code,'response',l.response,'at',l.created_at,'action',l.action);
end $$;
revoke all on function private.kids_projector_last(uuid,uuid) from public,anon,authenticated;

create or replace function private.kids_call(p_org uuid, p_unit uuid, p_action text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare a private.kids_attendance; c private.kids_guardian_calls; v_session uuid;
begin
 if auth.uid() is null or p_action not in('call','list','contacts') or p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'invalid_kids_call' using errcode='22023';end if;
 if p_action='list' then
  v_session:=nullif(p_data->>'session','')::uuid;
  if v_session is null or not private.kids_op_allowed(p_org,p_unit,v_session,'read') then raise exception 'kids_access_denied' using errcode='42501';end if;
  perform private.kids_projector_collect(p_unit);
  return jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'attendance',k.attendance_id,'child',p.full_name,'reason',k.reason,'message',k.message,'createdAt',k.created_at,'answer',k.answer,'answeredAt',k.answered_at,'tag',ka.tag_number,
    'screen',(select private.kids_projector_state(l.status_code,l.response,l.request_id) from private.kids_projector_log l where l.call_id=k.id and l.action='alert' order by l.id desc limit 1)) order by k.created_at desc)
   from private.kids_guardian_calls k join private.kids_profiles kp on kp.id=k.profile_id join public.people p on p.id=kp.person_id left join private.kids_attendance ka on ka.id=k.attendance_id
   where k.organization_id=p_org and k.unit_id=p_unit and k.session_id=v_session and k.created_at>now()-interval '12 hours'),'[]'::jsonb),
   'tags',coalesce((select jsonb_object_agg(x.id,x.tag_number) from private.kids_attendance x where x.session_id=v_session and x.checked_out_at is null and x.tag_number is not null),'{}'::jsonb),
   'projector',exists(select 1 from private.kids_projectors pj where pj.unit_id=p_unit and pj.organization_id=p_org and pj.enabled and pj.secret_id is not null),
   'projectorState',(select private.kids_projector_state(l.status_code,l.response,l.request_id) from private.kids_projector_log l join private.kids_projectors pj on pj.unit_id=l.unit_id
     where l.unit_id=p_unit and l.organization_id=p_org and l.created_at>=pj.updated_at and l.status_code is not null order by l.id desc limit 1));
 end if;
 if p_action='contacts' then
  select * into a from private.kids_attendance where id=nullif(p_data->>'attendance','')::uuid and organization_id=p_org and unit_id=p_unit;
  if a.id is null or not private.kids_op_allowed(p_org,p_unit,a.session_id,'read',a.group_id) then raise exception 'kids_access_denied' using errcode='42501';end if;
  -- O telefone só aparece enquanto a criança está na sala.
  if a.checked_out_at is not null then raise exception 'invalid_kids_call' using errcode='22023';end if;
  insert into public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,metadata) values(p_org,auth.uid(),'kids.guardian_contacts_viewed','kids_attendance',a.id::text,jsonb_build_object('unit_id',p_unit));
  return jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('name',gp.full_name,'relationship',g.relationship,'phone',coalesce(gp.phone,''),'app',gp.auth_user_id is not null,'brought',gp.id=a.arrival_guardian) order by gp.id=a.arrival_guardian desc,g.is_emergency desc,gp.full_name)
   from private.kids_guardians g join public.people gp on gp.id=g.person_id where g.profile_id=a.profile_id and g.organization_id=p_org and g.status='approved' and (g.valid_until is null or g.valid_until>=current_date)),'[]'::jsonb));
 end if;
 if coalesce(p_data->>'id','') !~ '^[0-9a-f-]{36}$' or p_data->>'reason' not in('diaper','crying','health','pickup','other') or length(coalesce(p_data->>'message',''))>200 then raise exception 'invalid_kids_call' using errcode='22023';end if;
 select * into c from private.kids_guardian_calls where id=(p_data->>'id')::uuid;
 if c.id is not null then return jsonb_build_object('ok',true,'id',c.id);end if;
 select * into a from private.kids_attendance where id=nullif(p_data->>'attendance','')::uuid and organization_id=p_org and unit_id=p_unit;
 if a.id is null or a.checked_out_at is not null then raise exception 'invalid_kids_call' using errcode='22023';end if;
 if not private.kids_op_allowed(p_org,p_unit,a.session_id,'read',a.group_id) then raise exception 'kids_access_denied' using errcode='42501';end if;
 if exists(select 1 from private.kids_guardian_calls where attendance_id=a.id and created_at>now()-interval '2 minutes' and answer is null) then raise exception 'kids_call_recent' using errcode='54000';end if;
 insert into private.kids_guardian_calls(id,organization_id,unit_id,attendance_id,profile_id,session_id,group_id,reason,message,created_by,projector)
  values((p_data->>'id')::uuid,p_org,p_unit,a.id,a.profile_id,a.session_id,a.group_id,p_data->>'reason',btrim(coalesce(p_data->>'message','')),auth.uid(),coalesce((p_data->>'projector')::boolean,true));
 insert into public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,metadata) values(p_org,auth.uid(),'kids.guardian_called','kids_attendance',a.id::text,jsonb_build_object('unit_id',p_unit,'reason',p_data->>'reason'));
 return jsonb_build_object('ok',true,'id',(p_data->>'id')::uuid);
end $function$;
revoke all on function private.kids_call(uuid,uuid,text,jsonb) from public,anon,authenticated;
