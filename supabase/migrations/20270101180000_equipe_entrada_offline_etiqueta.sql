-- Vinha Equipe: entrada de eventos com e sem internet, e dados da etiqueta do Kids.
-- O aparelho guarda só o resumo (sha256) do código de cada ingresso: com a lista em mãos ninguém refaz um QR Code.
create index event_ticket_items_entry_hash on private.event_ticket_items(event_id,(encode(extensions.digest(code::text,'sha256'),'hex')));
create index church_app_registrations_entry_hash on private.church_app_registrations(event_id,(encode(extensions.digest(code::text,'sha256'),'hex')));

-- Uma linha por leitura confirmada. O id vem do aparelho: reenviar a mesma leitura devolve o mesmo resultado.
create table private.event_entry_scans(
 id uuid primary key,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 event_id uuid not null references private.church_app_events(id) on delete cascade,
 entry_id uuid not null,
 actor_id uuid not null,
 scanned_at timestamptz not null,
 offline boolean not null,
 result text not null check(result in('ok','already')),
 first_at timestamptz not null,
 created_at timestamptz not null default clock_timestamp()
);
create index event_entry_scans_event on private.event_entry_scans(event_id,created_at);
create index event_entry_scans_org on private.event_entry_scans(organization_id);
alter table private.event_entry_scans enable row level security;
revoke all on private.event_entry_scans from public,anon,authenticated;

create function private.event_entry(p_org uuid,p_unit uuid,p_event uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e private.church_app_events;opens timestamptz;closes timestamptz;x jsonb;out_items jsonb:='[]'::jsonb;
 s private.event_entry_scans;t private.event_ticket_items;r private.church_app_registrations;
 at_ timestamptz;off_ boolean;res text;first_ timestamptz;nm text;tk text;eid uuid;
begin
 perform private.community_identity(p_org,p_unit,false);
 if not private.checkin_operator(p_org,p_unit) then raise exception 'event_ticket_denied' using errcode='42501';end if;
 select * into e from private.church_app_events where id=p_event and organization_id=p_org and unit_id=p_unit for share;
 if not found then raise exception 'event_ticket_denied' using errcode='42501';end if;
 if e.status<>'published' then raise exception 'event_ticket_closed' using errcode='40001';end if;
 -- Mesma janela da entrada com internet.
 opens:=case when e.commerce_mode='sale' then coalesce(e.pickup_at,e.starts_at) else e.starts_at-interval '2 hours' end;
 closes:=case when e.commerce_mode='sale' then e.ends_at else e.ends_at+interval '6 hours' end;
 if p_action='list' then
  if p_data is distinct from '{}'::jsonb then raise exception 'invalid_event_ticket' using errcode='22023';end if;
  return jsonb_build_object('event',e.id,'title',e.title,'now',clock_timestamp(),'opens',opens,'closes',closes,'items',coalesce((select jsonb_agg(jsonb_build_object('h',q.h,'n',q.n,'t',q.t,'at',q.at)) from (
   select encode(extensions.digest(i.code::text,'sha256'),'hex') h,i.name n,i.type_name t,i.checked_in_at at from private.event_ticket_items i join private.event_ticket_orders o on o.id=i.order_id where i.event_id=e.id and o.state='confirmed'
   union all
   select encode(extensions.digest(c.code::text,'sha256'),'hex'),c.name,'Inscrição',c.checked_in_at from private.church_app_registrations c where c.event_id=e.id and c.status='confirmed'
   limit 10000)q),'[]'::jsonb));
 elsif p_action<>'sync' then raise exception 'invalid_event_ticket' using errcode='22023';end if;
 if p_data is null or p_data-array['entries']<>'{}'::jsonb or jsonb_typeof(p_data->'entries') is distinct from 'array' or jsonb_array_length(p_data->'entries') not between 1 and 100 then raise exception 'invalid_event_ticket' using errcode='22023';end if;
 for x in select value from jsonb_array_elements(p_data->'entries') loop
  if jsonb_typeof(x)<>'object' or x-array['id','h','at','offline']<>'{}'::jsonb or not(x ?& array['id','h','at','offline']) or jsonb_typeof(x->'offline')<>'boolean' or x->>'h' !~ '^[0-9a-f]{64}$' then raise exception 'invalid_event_ticket' using errcode='22023';end if;
  off_:=(x->>'offline')::boolean;
  at_:=case when off_ then least((x->>'at')::timestamptz,clock_timestamp()) else clock_timestamp() end;
  res:=null;nm:=null;tk:=null;first_:=null;eid:=null;t:=null;r:=null;
  select i.* into t from private.event_ticket_items i join private.event_ticket_orders o on o.id=i.order_id where i.event_id=e.id and encode(extensions.digest(i.code::text,'sha256'),'hex')=x->>'h' and o.state='confirmed' for update of i;
  if t.id is not null then eid:=t.id;nm:=t.name;tk:=t.type_name;first_:=t.checked_in_at;
  else
   select c.* into r from private.church_app_registrations c where c.event_id=e.id and encode(extensions.digest(c.code::text,'sha256'),'hex')=x->>'h' and c.status='confirmed' for update;
   if r.id is not null then eid:=r.id;nm:=r.name;tk:='Inscrição';first_:=r.checked_in_at;end if;
  end if;
  select * into s from private.event_entry_scans where id=(x->>'id')::uuid;
  if s.id is not null and (s.event_id<>e.id or eid is not null and s.entry_id<>eid) then raise exception 'invalid_event_ticket' using errcode='22023';end if;
  if s.id is not null then res:=s.result;first_:=s.first_at;
  elsif eid is null then res:='invalid';
  elsif first_ is not null then res:='already';
  elsif at_ not between opens and closes or clock_timestamp()>closes+interval '7 days' then res:='closed';
  else
   begin
    if t.id is not null then
     update private.event_ticket_items set checked_in_at=at_,checked_in_by=auth.uid() where id=t.id;
    else
     update private.church_app_registrations set checked_in_at=at_,checked_in_by=auth.uid(),version=version+1,updated_at=clock_timestamp() where id=r.id;
    end if;
    insert into public.audit_logs(organization_id,actor_user_id,action,entity_type,entity_id,metadata) values(p_org,auth.uid(),case when t.id is not null then 'event.ticket.checkin' else 'member.agenda.checkin' end,case when t.id is not null then 'event_ticket_item' else 'church_app_registration' end,eid::text,jsonb_build_object('offline',off_,'at',at_));
    res:='ok';first_:=at_;
   -- Pagamento desfeito depois da inscrição: recusa só esta leitura, sem perder as outras do envio.
   exception when insufficient_privilege then res:='invalid';first_:=null;end;
  end if;
  if s.id is null and res in('ok','already') then
   insert into private.event_entry_scans(id,organization_id,event_id,entry_id,actor_id,scanned_at,offline,result,first_at) values((x->>'id')::uuid,p_org,e.id,eid,auth.uid(),at_,off_,res,first_);
  end if;
  out_items:=out_items||jsonb_build_array(jsonb_build_object('id',x->>'id','result',res,'name',coalesce(nm,''),'ticket',coalesce(tk,''),'first',first_));
 end loop;
 return jsonb_build_object('ok',true,'now',clock_timestamp(),'items',out_items);
end $$;
create function public.event_entry(p_org uuid,p_unit uuid,p_event uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql set search_path='' as $$select private.event_entry(p_org,p_unit,p_event,p_action,p_data)$$;
revoke all on function private.event_entry(uuid,uuid,uuid,text,jsonb),public.event_entry(uuid,uuid,uuid,text,jsonb) from public,anon;
grant execute on function private.event_entry(uuid,uuid,uuid,text,jsonb),public.event_entry(uuid,uuid,uuid,text,jsonb) to authenticated;

-- Etiqueta da criança: só quem recebe na sessão lê (mesma regra da leitura do QR Code da reserva).
create function public.kids_label(p_org uuid,p_unit uuid,p_attendance uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a private.kids_attendance;
begin
 select * into a from private.kids_attendance where id=p_attendance and organization_id=p_org and unit_id=p_unit;
 if a.id is null or not private.kids_op_allowed(p_org,p_unit,a.session_id,'receive',a.group_id) then raise exception 'kids_access_denied' using errcode='42501';end if;
 return (select jsonb_build_object('child',p.full_name,'tag',a.tag_number,'room',rm.name,'className',c.name,'session',s.name,
  'day',to_char(a.checked_in_at at time zone private.unit_timezone(p_unit),'DD/MM/YYYY'),'time',to_char(a.checked_in_at at time zone private.unit_timezone(p_unit),'HH24:MI'),
  'unit',u.name,'care',coalesce((select k2.instructions from private.kids_care k2 where k2.profile_id=a.profile_id),''))
  from private.kids_profiles k join public.people p on p.id=k.person_id join private.kids_sessions s on s.id=a.session_id
  join private.kids_session_rooms g on g.id=a.group_id join private.kids_rooms rm on rm.id=g.room_id join private.kids_classes c on c.id=g.class_id
  join public.organization_units u on u.id=p_unit where k.id=a.profile_id);
end $$;
revoke all on function public.kids_label(uuid,uuid,uuid) from public,anon;
grant execute on function public.kids_label(uuid,uuid,uuid) to authenticated;
