-- Kids menos burocrático (Vinha Equipe e painel).
-- Continua obrigatório: a criança só sai com um adulto autorizado, conferido por quem está na recepção, e tudo fica no histórico.
-- Deixa de impedir: equipe mínima, idade da turma, revisão da secretaria, prazo do comprovante, motivo e aceite na troca de sala.
-- Novo: cadastro rápido na porta, saída sem comprovante (registrada), sala incluída com a sessão aberta e encerramento automático.

CREATE OR REPLACE FUNCTION private.kids_operations_save(p_org uuid, p_unit uuid, p_request uuid, p_action text, p_id uuid, p_version integer, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid=auth.uid();fp text;result jsonb;cached private.kids_operation_requests;
 r private.kids_rooms;c private.kids_classes;s private.kids_sessions;g private.kids_session_rooms;a private.kids_assignments;
 present private.kids_attendance;k private.kids_profiles;person public.people;member public.organization_memberships;
 sid uuid;pid uuid;target uuid;cnt integer;next_status text;event_details jsonb='{}';event_attendance uuid;secret text;
begin
 perform private.require_confirmed_self_service_email();
 perform 1 from public.organizations where id=p_org for share;
 perform 1 from public.organization_units where id=p_unit and organization_id=p_org for share;
 perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for share;
 perform 1 from public.membership_unit_access x join public.organization_memberships m on m.id=x.membership_id where m.organization_id=p_org and m.user_id=actor for share of x;
 perform 1 from public.saas_unit_contracts where organization_id=p_org and unit_id=p_unit for share;
 if p_request is null or p_id is null or p_version is null or p_version<0 or p_action is null or p_data is null or jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>10000 then raise exception 'kids_invalid' using errcode='22023';end if;
 -- A written row, not only an advisory lock: stale repeatable-read snapshots
 -- must fail serialization instead of checking old occupancy or assignments.
 if not private.kids_op_allowed(p_org,p_unit,null,'configure') and not private.kids_op_allowed(p_org,p_unit,null,'receive') and not private.kids_op_allowed(p_org,p_unit,null,'supervise') and not exists(select 1 from private.kids_assignments x where x.organization_id=p_org and x.unit_id=p_unit and x.active and private.kids_op_allowed(p_org,p_unit,x.session_id,'read')) then raise exception 'kids_access_denied' using errcode='42501';end if;
 insert into private.kids_operation_mutex(unit_id) values(p_unit) on conflict(unit_id) do update set revision=private.kids_operation_mutex.revision+1;
 if p_action in ('room','class','session','group','assignment','sessionState') then
  if p_action='sessionState' then sid=p_id;else sid=nullif(p_data->>'sessionId','')::uuid;end if;
  if not private.kids_op_allowed(p_org,p_unit,sid,case when p_action='sessionState' and p_data->>'status'='open' then 'receive' when p_action='sessionState' then 'supervise' else 'configure' end) then raise exception 'kids_access_denied' using errcode='42501';end if;
 else
  if p_action='checkin' then sid=(p_data->>'sessionId')::uuid;
  else select * into present from private.kids_attendance where id=p_id and organization_id=p_org and unit_id=p_unit for update;
   if not found then raise exception 'kids_not_found' using errcode='P0002';end if;sid=present.session_id;
  end if;
  if not private.kids_op_allowed(p_org,p_unit,sid,case when p_action in ('recover','hold') then 'supervise' when p_action='transferAccept' then 'accept' else 'receive' end,case when p_action='transferAccept' then present.transfer_to else null end) then raise exception 'kids_access_denied' using errcode='42501';end if;
 end if;
 fp=encode(extensions.digest(jsonb_build_array(p_unit,p_action,p_id,p_version,p_data)::text,'sha256'),'hex');
 -- Serialize staff eligibility with suspensions and unit-scope revocations.
 perform 1 from public.organization_memberships m join private.kids_assignments x on x.member_id=m.id where x.session_id=sid order by m.id for share of m;
 perform 1 from public.membership_unit_access z join private.kids_assignments x on x.member_id=z.membership_id where x.session_id=sid order by z.membership_id,z.unit_id for share of z;
 perform 1 from public.people p join private.kids_assignments x on x.person_id=p.id where x.session_id=sid order by p.id for share of p;
 perform 1 from auth.users u join public.organization_memberships m on m.user_id=u.id join private.kids_assignments x on x.member_id=m.id where x.session_id=sid order by u.id for share of u;
 select * into cached from private.kids_operation_requests where organization_id=p_org and actor_id=actor and request_id=p_request;
 if found then if cached.fingerprint<>fp or cached.unit_id<>p_unit then raise exception 'kids_version_conflict' using errcode='40001';end if;return cached.result;end if;
 if p_action='room' then
  if p_data-array['name','location','capacity','active']<>'{}'::jsonb or not(p_data ?& array['name','location','capacity','active']) or jsonb_typeof(p_data->'active')<>'boolean' then raise exception 'kids_invalid' using errcode='22023';end if;
  select * into r from private.kids_rooms where id=p_id for update;
  if found and (r.organization_id<>p_org or r.unit_id<>p_unit) then raise exception 'kids_access_denied' using errcode='42501';end if;
  if coalesce(r.version,0)<>p_version then raise exception 'kids_version_conflict' using errcode='40001';end if;
  if exists(select 1 from private.kids_session_rooms x join private.kids_sessions y on y.id=x.session_id where x.room_id=p_id and y.status='open' and y.ends_at>clock_timestamp() and p_data->'active'='false'::jsonb) then raise exception 'kids_room_in_use' using errcode='40001';end if;
  insert into private.kids_rooms(id,organization_id,unit_id,name,location,capacity,active) values(p_id,p_org,p_unit,btrim(p_data->>'name'),p_data->>'location',(p_data->>'capacity')::integer,(p_data->>'active')::boolean)
  on conflict(id) do update set name=excluded.name,location=excluded.location,capacity=excluded.capacity,active=excluded.active,version=private.kids_rooms.version+1 returning version into cnt;
 elsif p_action='class' then
  if p_data-array['name','minMonths','maxMonths','active']<>'{}'::jsonb or not(p_data ?& array['name','minMonths','maxMonths','active']) or jsonb_typeof(p_data->'active')<>'boolean' then raise exception 'kids_invalid' using errcode='22023';end if;
  select * into c from private.kids_classes where id=p_id for update;
  if found and (c.organization_id<>p_org or c.unit_id<>p_unit) then raise exception 'kids_access_denied' using errcode='42501';end if;
  if coalesce(c.version,0)<>p_version then raise exception 'kids_version_conflict' using errcode='40001';end if;
  if exists(select 1 from private.kids_session_rooms x join private.kids_sessions y on y.id=x.session_id where x.class_id=p_id and y.status='open' and y.ends_at>clock_timestamp() and p_data->'active'='false'::jsonb) then raise exception 'kids_class_in_use' using errcode='40001';end if;
  insert into private.kids_classes(id,organization_id,unit_id,name,min_months,max_months,active) values(p_id,p_org,p_unit,btrim(p_data->>'name'),(p_data->>'minMonths')::integer,(p_data->>'maxMonths')::integer,(p_data->>'active')::boolean)
  on conflict(id) do update set name=excluded.name,min_months=excluded.min_months,max_months=excluded.max_months,active=excluded.active,version=private.kids_classes.version+1 returning version into cnt;
 elsif p_action='session' then
  if p_data-array['name','startsAt','endsAt']<>'{}'::jsonb or not(p_data ?& array['name','startsAt','endsAt']) then raise exception 'kids_invalid' using errcode='22023';end if;
  select * into s from private.kids_sessions where id=p_id for update;
  if found and (s.organization_id<>p_org or s.unit_id<>p_unit) then raise exception 'kids_access_denied' using errcode='42501';end if;
  if coalesce(s.version,0)<>p_version or s.id is not null and s.status not in ('draft','open') then raise exception 'kids_version_conflict' using errcode='40001';end if;
  insert into private.kids_sessions(id,organization_id,unit_id,name,starts_at,ends_at,created_by) values(p_id,p_org,p_unit,btrim(p_data->>'name'),(p_data->>'startsAt')::timestamptz,(p_data->>'endsAt')::timestamptz,actor)
  on conflict(id) do update set name=excluded.name,starts_at=excluded.starts_at,ends_at=excluded.ends_at,version=private.kids_sessions.version+1 returning version into cnt;
 elsif p_action in ('group','assignment','sessionState') then
  select * into s from private.kids_sessions where id=sid and organization_id=p_org and unit_id=p_unit for update;
  if not found then raise exception 'kids_not_found' using errcode='P0002';end if;
  if p_action='group' then
   if s.status not in ('draft','open') or p_data-array['sessionId','roomId','classId','capacity','minStaff']<>'{}'::jsonb or not(p_data ?& array['sessionId','roomId','classId','capacity','minStaff']) then raise exception 'kids_invalid' using errcode='22023';end if;
   select * into r from private.kids_rooms where id=(p_data->>'roomId')::uuid and organization_id=p_org and unit_id=p_unit and active for share;
   select * into c from private.kids_classes where id=(p_data->>'classId')::uuid and organization_id=p_org and unit_id=p_unit and active for share;
   if r.id is null or c.id is null or (p_data->>'capacity')::integer>r.capacity then raise exception 'kids_invalid' using errcode='22023';end if;
   select * into g from private.kids_session_rooms where id=p_id for update;
   if found and (g.organization_id<>p_org or g.unit_id<>p_unit or g.session_id<>sid or g.room_id<>r.id or g.class_id<>c.id) then raise exception 'kids_access_denied' using errcode='42501';end if;
   if coalesce(g.version,0)<>p_version then raise exception 'kids_version_conflict' using errcode='40001';end if;
   insert into private.kids_session_rooms(id,organization_id,unit_id,session_id,room_id,class_id,capacity,min_staff) values(p_id,p_org,p_unit,sid,r.id,c.id,(p_data->>'capacity')::integer,(p_data->>'minStaff')::integer)
   on conflict(id) do update set capacity=excluded.capacity,min_staff=excluded.min_staff,version=private.kids_session_rooms.version+1 returning version into cnt;
  elsif p_action='assignment' then
   if s.status not in ('draft','open') or p_data-array['sessionId','groupId','personId','role','canCare','active']<>'{}'::jsonb or not(p_data ?& array['sessionId','groupId','personId','role','canCare','active']) or jsonb_typeof(p_data->'canCare')<>'boolean' or jsonb_typeof(p_data->'active')<>'boolean' then raise exception 'kids_invalid' using errcode='22023';end if;
   select * into a from private.kids_assignments where id=p_id for update;
   if found and (a.organization_id<>p_org or a.unit_id<>p_unit or a.session_id<>sid or a.person_id<>(p_data->>'personId')::uuid) then raise exception 'kids_access_denied' using errcode='42501';end if;
   if coalesce(a.version,0)<>p_version then raise exception 'kids_version_conflict' using errcode='40001';end if;
   if a.id is not null and p_data->'active'='false'::jsonb then
    select * into person from public.people where id=a.person_id;select * into member from public.organization_memberships where id=a.member_id;
   else
    select * into person from public.people where id=(p_data->>'personId')::uuid and organization_id=p_org and unit_id=p_unit and status='active' and birth_date<=current_date-interval '18 years' for share;
    select * into member from public.organization_memberships where user_id=person.auth_user_id and organization_id=p_org and status='active' for share;
    if person.id is null or member.id is null or not private.kids_op_member_scope(member.id,p_org,p_unit) then raise exception 'kids_staff_identity_required' using errcode='22023';end if;
    perform 1 from auth.users where id=member.user_id and email_confirmed_at is not null and deleted_at is null and not coalesce(is_anonymous,false) and coalesce(banned_until,clock_timestamp())<=clock_timestamp() for share;
    if not found then raise exception 'kids_staff_identity_required' using errcode='22023';end if;
    if exists(select 1 from private.kids_assignments x join private.kids_sessions y on y.id=x.session_id where x.member_id=member.id and x.active and x.id<>p_id and y.status in ('draft','open') and (x.session_id=sid or y.starts_at<s.ends_at and y.ends_at>s.starts_at)) then raise exception 'kids_staff_overlap' using errcode='40001';end if;
   end if;
   insert into private.kids_assignments(id,organization_id,unit_id,session_id,group_id,person_id,member_id,role,can_care,active)
   values(p_id,p_org,p_unit,sid,nullif(p_data->>'groupId','')::uuid,person.id,member.id,p_data->>'role',(p_data->>'canCare')::boolean,(p_data->>'active')::boolean)
   on conflict(id) do update set group_id=excluded.group_id,role=excluded.role,can_care=excluded.can_care,active=excluded.active,version=private.kids_assignments.version+1 returning version into cnt;
  else
   if s.version<>p_version then raise exception 'kids_version_conflict' using errcode='40001';end if;
   if p_data-array['status','releasePresent']<>'{}'::jsonb or not(p_data ? 'status') or coalesce(p_data->>'status','') not in ('open','closed','cancelled') then raise exception 'kids_invalid' using errcode='22023';end if;next_status=p_data->>'status';
   if s.status='draft' and next_status='open' then
    if s.starts_at>clock_timestamp()+interval '24 hours' or s.ends_at<=clock_timestamp() or not exists(select 1 from private.kids_session_rooms where session_id=sid) then raise exception 'kids_session_not_ready' using errcode='22023';end if;
    if exists(select 1 from private.kids_session_rooms x join private.kids_rooms room_row on room_row.id=x.room_id join private.kids_classes class_row on class_row.id=x.class_id where x.session_id=sid and (not room_row.active or not class_row.active)) then raise exception 'kids_session_not_ready' using errcode='22023';end if;
    if exists(select 1 from private.kids_session_rooms x join private.kids_session_rooms y on y.room_id=x.room_id and y.session_id<>sid join private.kids_sessions other on other.id=y.session_id where x.session_id=sid and other.status='open' and other.ends_at>clock_timestamp() and other.starts_at<s.ends_at and other.ends_at>s.starts_at) then raise exception 'kids_room_overlap' using errcode='40001';end if;
   elsif s.status='open' and next_status='closed' then
    if exists(select 1 from private.kids_attendance where session_id=sid and status='present' and (hold or p_data->'releasePresent' is distinct from 'true'::jsonb)) then raise exception 'kids_children_present' using errcode='40001';end if;
    -- Encerrar com saídas esquecidas: a coordenação confirma e o histórico registra que não houve conferência na porta.
    -- A família não recebe o aviso de retirada, porque ninguém foi conferido.
    perform set_config('vinha.kids_silent','1',true);
    insert into private.kids_custody_events(organization_id,unit_id,session_id,attendance_id,actor_id,action,entity_id,details)
     select p_org,p_unit,sid,x.id,actor,'checkout',x.id,jsonb_build_object('closedWithSession',true) from private.kids_attendance x where x.session_id=sid and x.status='present';
    update private.kids_attendance set status='out',pickup_guardian=arrival_guardian,checked_out_by=actor,checked_out_at=clock_timestamp(),transfer_to=null,transfer_reason='',transfer_requested_by=null,version=version+1 where session_id=sid and status='present';
    update private.kids_session_rooms set occupied=0 where session_id=sid;
    perform set_config('vinha.kids_silent','',true);
   elsif not(s.status='draft' and next_status='cancelled') then raise exception 'kids_invalid' using errcode='22023';end if;
   update private.kids_sessions set status=next_status,version=version+1 where id=sid returning version into cnt;
  end if;
 else
  select * into s from private.kids_sessions where id=sid and organization_id=p_org and unit_id=p_unit for update;
  if s.id is null or s.status<>'open' then raise exception 'kids_session_not_open' using errcode='40001';end if;
  if p_action='checkin' then
   if p_version<>0 or p_data-array['sessionId','groupId','profileId','guardianId','identityConfirmed','receiptSecret']<>'{}'::jsonb or not(p_data ?& array['sessionId','groupId','profileId','guardianId','identityConfirmed','receiptSecret']) then raise exception 'kids_invalid' using errcode='22023';end if;
   pid=(p_data->>'profileId')::uuid;target=(p_data->>'groupId')::uuid;
  else
   if present.version<>p_version or present.status<>'present' then raise exception 'kids_version_conflict' using errcode='40001';end if;pid=present.profile_id;target=present.group_id;
  end if;
  select * into k from private.kids_profiles where id=pid and organization_id=p_org and unit_id=p_unit for update;
  select * into person from public.people where id=k.person_id and organization_id=p_org and unit_id=p_unit for share;
  if k.id is null or person.id is null then raise exception 'kids_access_denied' using errcode='42501';end if;
  if p_action in ('checkin','checkout','recover') then
   if p_data->'identityConfirmed' is distinct from 'true'::jsonb or not private.kids_op_guardian(p_org,p_unit,pid,(p_data->>'guardianId')::uuid) then raise exception 'kids_guardian_required' using errcode='42501';end if;
  end if;
  if p_action in ('checkin','recover') then
   secret=p_data->>'receiptSecret';if secret is null or secret !~ '^[a-f0-9]{64}$' then raise exception 'kids_invalid' using errcode='22023';end if;
  end if;
  if p_action='checkin' then
   if k.status<>'active' or person.status not in ('active','pending') or person.birth_date<=current_date-interval '18 years' then raise exception 'kids_child_not_ready' using errcode='22023';end if;
   select * into g from private.kids_session_rooms where id=target and session_id=sid for update;
   select * into c from private.kids_classes where id=g.class_id and active for share;
   perform 1 from private.kids_rooms where id=g.room_id and active for share;
   if g.id is null or c.id is null or not found then raise exception 'kids_invalid' using errcode='22023';end if;
   -- Idade da turma e equipe mínima orientam a escolha da sala (a tela avisa), mas não impedem a entrada.
   update private.kids_session_rooms set occupied=occupied+1 where id=g.id and occupied<capacity returning occupied into cnt;
   if not found then raise exception 'kids_capacity_full' using errcode='40001';end if;
   -- This write also serializes identity transfer/archival with admission.
   update private.kids_profiles set version=version+1 where id=k.id;
   insert into private.kids_attendance(id,organization_id,unit_id,session_id,group_id,profile_id,arrival_guardian,checked_in_by,receipt_hash,receipt_expires_at)
   values(p_id,p_org,p_unit,sid,g.id,k.id,(p_data->>'guardianId')::uuid,actor,encode(extensions.digest(secret,'sha256'),'hex'),least(s.ends_at+interval '4 hours',clock_timestamp()+interval '12 hours')) returning * into present;
   event_details=jsonb_build_object('groupId',g.id,'guardianId',present.arrival_guardian,'identityConfirmed',true);cnt=1;
  elsif p_action='checkout' then
   if p_data-array['guardianId','identityConfirmed','receiptSecret','withoutReceipt']<>'{}'::jsonb or not(p_data ?& array['guardianId','identityConfirmed']) then raise exception 'kids_invalid' using errcode='22023';end if;
   if present.hold or present.transfer_to is not null then raise exception 'kids_hold_or_transfer_pending' using errcode='40001';end if;
   if present.failed_attempts>=5 and p_data->'withoutReceipt' is distinct from 'true'::jsonb then raise exception 'kids_receipt_recovery_required' using errcode='40001';end if;
   if p_data->'withoutReceipt' is distinct from 'true'::jsonb and (coalesce(p_data->>'receiptSecret','') !~ '^[a-f0-9]{64}$' or encode(extensions.digest(p_data->>'receiptSecret','sha256'),'hex')<>present.receipt_hash) then
    update private.kids_attendance set failed_attempts=failed_attempts+1,version=version+1 where id=p_id returning * into present;
    result=jsonb_build_object('ok',false,'id',p_id,'version',present.version,'reason','receipt_invalid','remainingAttempts',5-present.failed_attempts);
    event_details=jsonb_build_object('attempt',present.failed_attempts);
   else
    update private.kids_attendance set status='out',pickup_guardian=(p_data->>'guardianId')::uuid,checked_out_by=actor,checked_out_at=clock_timestamp(),version=version+1 where id=p_id returning * into present;
    update private.kids_session_rooms set occupied=occupied-1 where id=present.group_id;
    event_details=jsonb_build_object('groupId',present.group_id,'guardianId',present.pickup_guardian,'identityConfirmed',true,'withoutReceipt',p_data->'withoutReceipt' is not distinct from 'true'::jsonb);
   end if;cnt=present.version;
  elsif p_action='recover' then
   if p_data-array['guardianId','identityConfirmed','receiptSecret','reason']<>'{}'::jsonb or not(p_data ?& array['guardianId','identityConfirmed','receiptSecret','reason']) or length(btrim(p_data->>'reason'))>500 then raise exception 'kids_invalid' using errcode='22023';end if;
   update private.kids_attendance set receipt_hash=encode(extensions.digest(secret,'sha256'),'hex'),receipt_expires_at=clock_timestamp()+interval '2 hours',failed_attempts=0,version=version+1 where id=p_id returning * into present;
   event_details=jsonb_build_object('guardianId',(p_data->>'guardianId')::uuid,'identityConfirmed',true,'reason',p_data->>'reason');cnt=present.version;
  elsif p_action='hold' then
   if p_data-array['hold','reason']<>'{}'::jsonb or not(p_data ?& array['hold','reason']) or jsonb_typeof(p_data->'hold')<>'boolean' or length(btrim(p_data->>'reason'))>500 then raise exception 'kids_invalid' using errcode='22023';end if;
   update private.kids_attendance set hold=(p_data->>'hold')::boolean,hold_reason=p_data->>'reason',version=version+1 where id=p_id returning * into present;
   event_details=jsonb_build_object('hold',present.hold,'reason',present.hold_reason);cnt=present.version;
  elsif p_action='transfer' then
   if p_data-array['targetGroupId','reason']<>'{}'::jsonb or not(p_data ? 'targetGroupId') or length(coalesce(p_data->>'reason',''))>500 then raise exception 'kids_invalid' using errcode='22023';end if;
   target=(p_data->>'targetGroupId')::uuid;
   -- A troca de sala vale na hora: sem pedido, motivo nem aceite da sala de destino.
   select * into g from private.kids_session_rooms where id=target and session_id=sid and id<>present.group_id for update;
   if not found then raise exception 'kids_invalid' using errcode='22023';end if;
   update private.kids_session_rooms set occupied=occupied+1 where id=g.id and occupied<capacity;
   if not found then raise exception 'kids_capacity_full' using errcode='40001';end if;
   update private.kids_session_rooms set occupied=occupied-1 where id=present.group_id;
   event_details=jsonb_strip_nulls(jsonb_build_object('fromGroupId',present.group_id,'toGroupId',g.id,'reason',nullif(btrim(coalesce(p_data->>'reason','')),'')));
   update private.kids_attendance set group_id=g.id,transfer_to=null,transfer_reason='',transfer_requested_by=null,version=version+1 where id=p_id returning * into present;cnt=present.version;
  elsif p_action='transferAccept' then
   if p_data<>'{}'::jsonb or present.transfer_to is null or present.hold then raise exception 'kids_invalid' using errcode='22023';end if;
   if actor=present.transfer_requested_by and not private.kids_op_allowed(p_org,p_unit,sid,'supervise') then raise exception 'kids_receiving_team_required' using errcode='42501';end if;
   select * into g from private.kids_session_rooms where id=present.transfer_to and session_id=sid for update;
   select * into c from private.kids_classes where id=g.class_id and active;
   if c.id is null then raise exception 'kids_invalid' using errcode='22023';end if;
   update private.kids_session_rooms set occupied=occupied+1 where id=g.id and occupied<capacity returning occupied into cnt;
   if not found then raise exception 'kids_capacity_full' using errcode='40001';end if;
   update private.kids_session_rooms set occupied=occupied-1 where id=present.group_id;
   event_details=jsonb_build_object('fromGroupId',present.group_id,'toGroupId',g.id,'requestActor',present.transfer_requested_by);
   update private.kids_attendance set group_id=g.id,transfer_to=null,transfer_reason='',transfer_requested_by=null,version=version+1 where id=p_id returning * into present;cnt=present.version;
  elsif p_action='transferCancel' then
   if p_data<>'{}'::jsonb or present.transfer_to is null then raise exception 'kids_invalid' using errcode='22023';end if;
   event_details=jsonb_build_object('fromGroupId',present.group_id,'toGroupId',present.transfer_to);
   update private.kids_attendance set transfer_to=null,transfer_reason='',transfer_requested_by=null,version=version+1 where id=p_id returning * into present;cnt=present.version;
  else raise exception 'kids_invalid' using errcode='22023';end if;
  event_attendance=present.id;
 end if;
 if result is null then result=jsonb_build_object('ok',true,'id',p_id,'version',cnt);end if;
 insert into private.kids_custody_events(organization_id,unit_id,session_id,attendance_id,actor_id,action,entity_id,details)
 values(p_org,p_unit,sid,event_attendance,actor,case when result->>'ok'='false' then 'receiptRefused' else p_action end,p_id,event_details);
 -- Never persist receipt secrets, health contents or identity documents here.
 insert into private.kids_operation_requests(organization_id,unit_id,actor_id,request_id,fingerprint,result) values(p_org,p_unit,actor,p_request,fp,result);
 return result;
end $function$;

CREATE OR REPLACE FUNCTION private.kids_op_guardian(p_org uuid, p_unit uuid, p_profile uuid, p_person uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform 1 from public.people where id=p_person and organization_id=p_org and unit_id=p_unit and status='active' and (birth_date is null or birth_date<=current_date-interval '18 years') for share;
 if not found then return false;end if;
 perform 1 from private.kids_guardians where organization_id=p_org and unit_id=p_unit and profile_id=p_profile and person_id=p_person and status='approved' and can_pickup and (valid_until is null or valid_until>=(clock_timestamp() at time zone private.unit_timezone(p_unit))::date) for share;
 return found;
end $function$;

CREATE OR REPLACE FUNCTION private.kids_admission_choices(p_org uuid, p_unit uuid, p_session uuid, p_search text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 perform private.require_confirmed_self_service_email();
 if not private.kids_op_allowed(p_org,p_unit,p_session,'receive') then raise exception 'kids_access_denied' using errcode='42501';end if;
 if p_search is null or length(btrim(p_search)) not between 2 and 80 then raise exception 'kids_invalid' using errcode='22023';end if;
 select coalesce(jsonb_agg(x.entry order by x.name),'[]'::jsonb) into result from (
 select p.full_name name,jsonb_build_object('id',k.id,'name',p.full_name,'birthDate',p.birth_date,'guardians',(select coalesce(jsonb_agg(jsonb_build_object('id',adult.id,'name',adult.full_name) order by adult.full_name),'[]'::jsonb) from private.kids_guardians g join public.people adult on adult.id=g.person_id and adult.organization_id=g.organization_id and adult.unit_id=g.unit_id where g.profile_id=k.id and g.status='approved' and g.can_pickup and (g.valid_until is null or g.valid_until>=(clock_timestamp() at time zone private.unit_timezone(p_unit))::date) and adult.status='active' and (adult.birth_date is null or adult.birth_date<=current_date-interval '18 years'))) entry
 from private.kids_profiles k join public.people p on p.id=k.person_id and p.organization_id=k.organization_id and p.unit_id=k.unit_id
 where k.organization_id=p_org and k.unit_id=p_unit and k.status='active' and p.status in ('active','pending') and (p.birth_date is null or p.birth_date>current_date-interval '18 years') and strpos(lower(p.full_name),lower(btrim(p_search)))>0
 and not exists(select 1 from private.kids_attendance a where a.profile_id=k.id and (a.status='present' or a.session_id=p_session)) order by p.full_name,k.id limit 20) x;
 return jsonb_build_object('unitId',p_unit,'items',result);
end $function$;

CREATE OR REPLACE FUNCTION private.kids_operations_page(p_org uuid, p_unit uuid, p_session uuid DEFAULT NULL::uuid, p_after uuid DEFAULT NULL::uuid, p_search text DEFAULT ''::text, p_status text DEFAULT 'present'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare sid uuid=p_session;manager boolean;receiver boolean;supervisor boolean;items jsonb;next_id uuid;result jsonb;
begin
 perform private.require_confirmed_self_service_email();
 manager=private.kids_op_allowed(p_org,p_unit,null,'configure');
 if not manager and not private.kids_allowed(p_org,p_unit,'read') and not exists(select 1 from private.kids_sessions s where s.organization_id=p_org and s.unit_id=p_unit and private.kids_op_allowed(p_org,p_unit,s.id)) then raise exception 'kids_access_denied' using errcode='42501';end if;
 if p_status is null or p_status not in ('present','out','all') or p_search is null or length(p_search)>100 then raise exception 'kids_invalid' using errcode='22023';end if;
 if sid is null then select id into sid from private.kids_sessions s where organization_id=p_org and unit_id=p_unit and s.archived_at is null and private.kids_op_allowed(p_org,p_unit,s.id) order by (status='open' and ends_at>now()-interval '2 hours') desc,
  (status='draft' and ends_at>now() and exists(select 1 from private.kids_session_rooms g where g.session_id=s.id)) desc,
  (status not in('closed','cancelled') and ends_at>now()) desc,
  case when ends_at>now() then starts_at end asc nulls last,
  starts_at desc limit 1;end if;
 if sid is not null and not exists(select 1 from private.kids_sessions s where s.id=sid and s.organization_id=p_org and s.unit_id=p_unit and private.kids_op_allowed(p_org,p_unit,s.id)) then raise exception 'kids_access_denied' using errcode='42501';end if;
 receiver=coalesce(private.kids_op_allowed(p_org,p_unit,sid,'receive'),false);supervisor=coalesce(private.kids_op_allowed(p_org,p_unit,sid,'supervise'),false);
 select coalesce(jsonb_agg(x.entry order by x.id),'[]'::jsonb) into items from (
 select a.id,jsonb_build_object('id',a.id,'profileId',a.profile_id,'name',p.full_name,'review',exists(select 1 from private.member_family_requests fr where fr.profile_id=a.profile_id and fr.kind='kids.create' and fr.status='pending'),'groupId',a.group_id,'status',a.status,'version',a.version,'tag',a.tag_number,'inAt',a.checked_in_at,'outAt',a.checked_out_at,
 'hold',a.hold,'holdReason',case when supervisor then a.hold_reason else '' end,'transferTo',a.transfer_to,'canAccept',a.transfer_to is not null and private.kids_op_allowed(p_org,p_unit,sid,'accept',a.transfer_to),
 'failedAttempts',case when receiver then a.failed_attempts else 0 end,'receiptExpiresAt',case when receiver then a.receipt_expires_at else null end,
 'guardians',case when receiver then (select coalesce(jsonb_agg(jsonb_build_object('id',g.person_id,'name',adult.full_name) order by adult.full_name),'[]'::jsonb) from private.kids_guardians g join public.people adult on adult.id=g.person_id and adult.organization_id=g.organization_id and adult.unit_id=g.unit_id where g.profile_id=a.profile_id and g.status='approved' and g.can_pickup and (g.valid_until is null or g.valid_until>=(clock_timestamp() at time zone private.unit_timezone(p_unit))::date) and adult.status='active' and (adult.birth_date is null or adult.birth_date<=current_date-interval '18 years')) else '[]'::jsonb end,
 'care',case when private.kids_allowed(p_org,p_unit,'care') or exists(select 1 from private.kids_assignments z where z.session_id=sid and z.active and z.can_care and (z.group_id=a.group_id or z.group_id is null) and private.kids_op_staff(p_org,p_unit,sid,array[z.role],a.group_id) and z.member_id in(select m.id from public.organization_memberships m where m.user_id=auth.uid())) then (select instructions from private.kids_care where profile_id=a.profile_id) else null end) entry
 from private.kids_attendance a join private.kids_profiles k on k.id=a.profile_id join public.people p on p.id=k.person_id
 where a.organization_id=p_org and a.unit_id=p_unit and a.session_id=sid and (p_status='all' or a.status=p_status) and (p_after is null or a.id>p_after) and strpos(lower(p.full_name),lower(p_search))>0
 and (receiver or private.kids_op_staff(p_org,p_unit,sid,array['teacher','assistant'],a.group_id) or a.transfer_to is not null and private.kids_op_staff(p_org,p_unit,sid,array['teacher'],a.transfer_to)) order by a.id limit 50) x;
 if jsonb_array_length(items)=50 then next_id=(items->49->>'id')::uuid;end if;
 result=jsonb_build_object('unitId',p_unit,'sessionId',sid,'canConfigure',manager,'canSupervise',supervisor,'canReceive',receiver,'canDirectory',private.kids_allowed(p_org,p_unit,'read'),'updatedAt',clock_timestamp(),'items',items,'nextCursor',next_id,
 'rooms',case when manager then (select coalesce(jsonb_agg(to_jsonb(x) order by x.name),'[]'::jsonb) from (select id,name,location,capacity,active,version from private.kids_rooms where organization_id=p_org and unit_id=p_unit order by name limit 200) x) else '[]'::jsonb end,
 'classes',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'minMonths',min_months,'maxMonths',max_months,'active',active,'version',version) order by name),'[]'::jsonb) from (select * from private.kids_classes where organization_id=p_org and unit_id=p_unit order by name limit 200) x) else '[]'::jsonb end,
 'sessions',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'startsAt',starts_at,'endsAt',ends_at,'status',status,'version',version,
  'autoOpen',coalesce((select ss.auto_open from private.kids_session_series ss where ss.id=series_id),true)) order by starts_at desc),'[]'::jsonb) from (select * from private.kids_sessions s where organization_id=p_org and unit_id=p_unit and (s.archived_at is null or s.id=sid) and private.kids_op_allowed(p_org,p_unit,s.id) order by (id=sid) desc,starts_at desc limit 60) x),
 'groups',(select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'roomId',g.room_id,'classId',g.class_id,'room',r.name,'className',c.name,'minMonths',c.min_months,'maxMonths',c.max_months,'capacity',g.capacity,'occupied',g.occupied,'reserved',(select count(*) from private.kids_member_reservations z where z.group_id=g.id and z.status='reserved' and private.member_kids_guardian(z.organization_id,z.unit_id,z.profile_id,z.person_id) and not exists(select 1 from private.kids_attendance a where a.session_id=z.session_id and a.profile_id=z.profile_id)),'minStaff',g.min_staff,'staffCount',private.kids_op_staff_count(p_org,p_unit,sid,g.id),'version',g.version) order by r.name),'[]'::jsonb) from private.kids_session_rooms g join private.kids_rooms r on r.id=g.room_id join private.kids_classes c on c.id=g.class_id where g.session_id=sid and (receiver or private.kids_op_staff(p_org,p_unit,sid,array['teacher','assistant'],g.id))),
 'assignments',case when supervisor then (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'personId',a.person_id,'name',p.full_name,'groupId',a.group_id,'role',a.role,'canCare',a.can_care,'active',a.active,'version',a.version) order by p.full_name),'[]'::jsonb) from private.kids_assignments a join public.people p on p.id=a.person_id where a.session_id=sid) else '[]'::jsonb end,
 'history',case when supervisor then (select coalesce(jsonb_agg(x.entry order by x.id desc),'[]'::jsonb) from (select e.id,jsonb_build_object('id',e.id::text,'action',e.action,'at',e.created_at,'actor',coalesce(nullif(p.full_name,''),'Operador'),'child',child.full_name,'details',e.details) entry from private.kids_custody_events e left join public.profiles p on p.id=e.actor_id left join private.kids_attendance a on a.id=e.attendance_id left join private.kids_profiles k on k.id=a.profile_id left join public.people child on child.id=k.person_id where e.organization_id=p_org and e.unit_id=p_unit and (sid is null and e.session_id is null or e.session_id=sid) order by e.id desc limit 50) x) else '[]'::jsonb end);
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.kids_pass(p_org uuid, p_unit uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r private.kids_member_reservations; a private.kids_attendance; s private.kids_sessions;
begin
 if coalesce(p_code,'') !~ '^[a-f0-9]{64}$' then raise exception 'kids_invalid' using errcode='22023';end if;
 select * into r from private.kids_member_reservations where pass_code=p_code and organization_id=p_org and unit_id=p_unit;
 if r.id is null then
  -- Comprovante entregue na recepção: a mesma leitura serve para a saída.
  select * into a from private.kids_attendance x where x.receipt_hash=encode(extensions.digest(p_code,'sha256'),'hex') and x.organization_id=p_org and x.unit_id=p_unit and x.status='present';
  -- QR de uma criança que já saiu ou reserva cancelada: não revela nada.
  if a.id is null then return jsonb_build_object('found',false);end if;
  r.session_id:=a.session_id;r.group_id:=a.group_id;r.profile_id:=a.profile_id;
 end if;
 select * into s from private.kids_sessions where id=r.session_id;
 if not private.kids_op_allowed(p_org,p_unit,r.session_id,'receive',r.group_id) then raise exception 'kids_access_denied' using errcode='42501';end if;
 select * into a from private.kids_attendance where session_id=r.session_id and profile_id=r.profile_id;
 return jsonb_build_object('found',true,'reservation',r.id,'sessionId',r.session_id,'session',s.name,'sessionStatus',s.status,'startsAt',s.starts_at,'groupId',r.group_id,
  'room',(select rm.name from private.kids_session_rooms g join private.kids_rooms rm on rm.id=g.room_id where g.id=r.group_id),
  'profileId',r.profile_id,'child',(select p.full_name from private.kids_profiles k join public.people p on p.id=k.person_id where k.id=r.profile_id),
  'birthDate',(select p.birth_date from private.kids_profiles k join public.people p on p.id=k.person_id where k.id=r.profile_id),
  'photo',(select coalesce(p.photo_path,'') from private.kids_profiles k join public.people p on p.id=k.person_id where k.id=r.profile_id),
  'care',(select left(instructions,400) from private.kids_care where profile_id=r.profile_id),
  'reservedBy',r.person_id,
  'guardians',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'relationship',g.relationship,'temporary',g.temporary,'validUntil',g.valid_until,'photo',coalesce(p.photo_path,'')) order by (p.id=r.person_id) desc,g.temporary,p.full_name)
   from private.kids_guardians g join public.people p on p.id=g.person_id
   where g.profile_id=r.profile_id and g.status='approved' and g.can_pickup and (g.valid_until is null or g.valid_until>=(clock_timestamp() at time zone private.unit_timezone(p_unit))::date)
    and p.status='active' and (p.birth_date is null or p.birth_date<=current_date-interval '18 years')),'[]'::jsonb),
  'attendance',case when a.id is null then null else jsonb_build_object('id',a.id,'version',a.version,'status',a.status,'tag',a.tag_number,'guardian',a.arrival_guardian) end);
end $function$;

CREATE OR REPLACE FUNCTION public.kids_pickup_guardians(p_org uuid, p_unit uuid, p_attendance uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a private.kids_attendance;
begin
 select * into a from private.kids_attendance where id=p_attendance and organization_id=p_org and unit_id=p_unit;
 if a.id is null or not private.kids_op_allowed(p_org,p_unit,a.session_id,'receive',a.group_id) then raise exception 'kids_access_denied' using errcode='42501';end if;
 return jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name,'relationship',g.relationship,'arrived',p.id=a.arrival_guardian) order by (p.id=a.arrival_guardian) desc,p.full_name)
  from private.kids_guardians g join public.people p on p.id=g.person_id
  where g.profile_id=a.profile_id and g.organization_id=p_org and g.status='approved' and g.can_pickup
   and (g.valid_until is null or g.valid_until>=(clock_timestamp() at time zone private.unit_timezone(p_unit))::date)
   and p.status='active' and (p.birth_date is null or p.birth_date<=current_date-interval '18 years')),'[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION private.kids_family_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare child text; born date; room text; adult text; zone text; today date; family uuid[]; team uuid[]; age int;
begin
 if coalesce(current_setting('vinha.kids_silent',true),'')='1' then return new; end if;
 if tg_op='INSERT' and new.status<>'present' then return new; end if;
 if tg_op='UPDATE' and not (old.status='present' and new.status='out') then return new; end if;
 select split_part(btrim(p.full_name),' ',1),p.birth_date into child,born from private.kids_profiles k join public.people p on p.id=k.person_id where k.id=new.profile_id;
 select r.name into room from private.kids_session_rooms g join private.kids_rooms r on r.id=g.room_id where g.id=new.group_id;
 zone:=coalesce(private.unit_timezone(new.unit_id),'America/Sao_Paulo');
 today:=(clock_timestamp() at time zone zone)::date;
 -- Família: responsáveis aprovados e permanentes (nunca dados de saúde).
 select coalesce(array_agg(distinct p.auth_user_id),'{}') into family from private.kids_guardians g join public.people p on p.id=g.person_id
  where g.profile_id=new.profile_id and g.status='approved' and not g.temporary and p.auth_user_id is not null;
 if tg_op='INSERT' then
  perform private.kids_push(new.organization_id,new.unit_id,family,coalesce(child,'Criança')||' chegou ao Kids',
   'Entrada às '||to_char(new.checked_in_at at time zone zone,'HH24:MI')||coalesce(' na '||room,'')||'. Guarde o comprovante para a retirada.');
  -- Aniversário hoje: lembrete à equipe escalada na sala e à coordenação da sessão.
  if born is not null and to_char(born,'MMDD')=to_char(today,'MMDD') then
   age:=extract(year from age(today,born))::int;
   select coalesce(array_agg(distinct p.auth_user_id),'{}') into team from private.kids_assignments a join public.people p on p.id=a.person_id
    where a.session_id=new.session_id and a.active and a.declined_at is null and p.auth_user_id is not null
      and (a.group_id=new.group_id or a.role='supervisor');
   perform private.kids_push(new.organization_id,new.unit_id,team,'🎂 Aniversário'||coalesce(' na '||room,' no Kids'),
    coalesce(child,'Uma criança')||' faz '||age||case when age=1 then ' ano' else ' anos' end||' hoje e acabou de chegar. Que tal celebrar com a turma?');
  end if;
 else
  select split_part(btrim(p.full_name),' ',1) into adult from public.people p where p.id=new.pickup_guardian;
  perform private.kids_push(new.organization_id,new.unit_id,family,coalesce(child,'Criança')||' saiu do Kids',
   'Retirada às '||to_char(coalesce(new.checked_out_at,clock_timestamp()) at time zone zone,'HH24:MI')||coalesce(' com '||adult,'')||'. Se não reconhece esta retirada, fale com a equipe agora.');
 end if;
 return new;
exception when others then
 -- Os avisos nunca impedem a entrada ou a retirada.
 return new;
end $function$;

CREATE OR REPLACE FUNCTION private.kids_series_autoopen()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s private.kids_sessions; opened integer:=0;
begin
 -- Sessões que já acabaram e não têm criança presente encerram sozinhas: antes ficavam abertas para sempre,
 -- apareciam na recepção no lugar da sessão do dia e impediam mudanças nas salas.
 update private.kids_sessions k set status='closed',version=version+1
  where k.status='open' and k.ends_at<now()-interval '2 hours' and not exists(select 1 from private.kids_attendance a where a.session_id=k.id and a.status='present');
 -- Abre 30 minutos antes. A equipe incompleta aparece como aviso na tela, mas não impede a abertura.
 for s in select k.* from private.kids_sessions k left join private.kids_session_series x on x.id=k.series_id
  where k.status='draft' and k.archived_at is null and coalesce(x.auto_open,true) and k.starts_at<=now()+interval '30 minutes' and k.ends_at>now() for update of k skip locked loop
  continue when not exists(select 1 from private.kids_session_rooms where session_id=s.id);
  continue when exists(select 1 from private.kids_session_rooms g join private.kids_rooms r on r.id=g.room_id join private.kids_classes c on c.id=g.class_id where g.session_id=s.id and (not r.active or not c.active));
  continue when exists(select 1 from private.kids_session_rooms x join private.kids_session_rooms y on y.room_id=x.room_id and y.session_id<>s.id join private.kids_sessions o on o.id=y.session_id
   where x.session_id=s.id and o.status='open' and o.ends_at>now() and o.starts_at<s.ends_at and o.ends_at>s.starts_at);
  update private.kids_sessions set status='open',version=version+1 where id=s.id;
  opened:=opened+1;
 end loop;
 return opened;
end $function$;

-- Cadastro rápido na porta: criança e responsável em um passo só (antes eram sete).
-- p_data: {childName, birthDate, guardianName, phone, relationship, care?} ou {profileId, guardianName, phone, relationship}
-- para incluir mais um adulto em uma criança já cadastrada. Nesse caso a autorização vale só no dia.
create or replace function public.kids_quick_child(p_org uuid,p_unit uuid,p_request uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare actor uuid:=auth.uid(); prof private.kids_profiles; child public.people; adult uuid; digits text; born date; today date; fresh boolean:=false; sent text; seen private.kids_requests; res jsonb; care text;
begin
 perform private.require_confirmed_self_service_email();
 if p_org is null or p_unit is null or not exists(select 1 from public.organization_units where id=p_unit and organization_id=p_org)
  or not (coalesce(private.kids_allowed(p_org,p_unit,'write'),false) or coalesce(private.kids_op_allowed(p_org,p_unit,null,'receive'),false)
   or exists(select 1 from private.kids_sessions s where s.organization_id=p_org and s.unit_id=p_unit and s.status='open' and s.ends_at>now()-interval '2 hours' and private.kids_op_allowed(p_org,p_unit,s.id,'receive'))) then
  raise exception 'kids_access_denied' using errcode='42501';end if;
 if p_request is null or jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>6000
  or p_data-array['profileId','childName','birthDate','guardianName','phone','relationship','care']<>'{}'::jsonb
  or exists(select 1 from jsonb_each(p_data) e where jsonb_typeof(e.value)<>'string')
  or length(btrim(coalesce(p_data->>'guardianName',''))) not between 2 and 160 or length(btrim(coalesce(p_data->>'relationship',''))) not between 2 and 80
  or length(coalesce(p_data->>'phone',''))>40 or length(coalesce(p_data->>'care',''))>1000 then raise exception 'kids_invalid' using errcode='22023';end if;
 digits:=regexp_replace(coalesce(p_data->>'phone',''),'\D','','g');
 if length(digits)>11 and left(digits,2)='55' then digits:=substr(digits,3);end if;
 if length(digits) not in (10,11) then raise exception 'kids_phone_required' using errcode='22023';end if;
 sent:=encode(extensions.digest(jsonb_build_array(p_unit,'quick',p_data)::text,'sha256'),'hex');
 perform pg_advisory_xact_lock(hashtextextended(p_org::text||actor::text||p_request::text,0));
 select * into seen from private.kids_requests where organization_id=p_org and actor_id=actor and request_id=p_request;
 if found then if seen.fingerprint<>sent then raise exception 'kids_version_conflict' using errcode='40001';end if;return seen.result;end if;
 today:=(clock_timestamp() at time zone private.unit_timezone(p_unit))::date;
 if p_data ? 'profileId' then
  select * into prof from private.kids_profiles where id=(p_data->>'profileId')::uuid and organization_id=p_org and unit_id=p_unit and status='active' for update;
  if not found then raise exception 'kids_not_found' using errcode='P0002';end if;
  -- Criança que já está na sala: só a coordenação inclui um novo adulto para a retirada.
  if exists(select 1 from private.kids_attendance a where a.profile_id=prof.id and a.status='present' and not coalesce(private.kids_op_allowed(p_org,p_unit,a.session_id,'supervise'),false)) then raise exception 'kids_supervision_required' using errcode='42501';end if;
 else
  born:=nullif(p_data->>'birthDate','')::date;
  if length(btrim(coalesce(p_data->>'childName',''))) not between 2 and 160 or born is null or born>today or born<=today-interval '18 years' then raise exception 'kids_invalid' using errcode='22023';end if;
  -- Mesmo nome e nascimento: é a mesma criança. Peça a busca, para não duplicar nem liberar outro adulto sem conferência.
  if exists(select 1 from public.people p where p.organization_id=p_org and p.unit_id=p_unit and p.status in ('active','pending') and lower(btrim(p.full_name))=lower(btrim(p_data->>'childName')) and p.birth_date=born) then raise exception 'kids_possible_duplicate' using errcode='23505';end if;
  insert into public.people(id,organization_id,unit_id,full_name,birth_date,journey_status,status) values(gen_random_uuid(),p_org,p_unit,btrim(p_data->>'childName'),born,'Visitante','active') returning * into child;
  insert into private.kids_profiles(id,organization_id,unit_id,person_id,created_by,review_status) values(gen_random_uuid(),p_org,p_unit,child.id,actor,'approved') returning * into prof;
  fresh:=true;
 end if;
 -- Reaproveita o adulto já cadastrado com o mesmo nome e telefone.
 select p.id into adult from public.people p where p.organization_id=p_org and p.unit_id=p_unit and p.status='active' and p.id<>prof.person_id
  and lower(btrim(p.full_name))=lower(btrim(p_data->>'guardianName')) and right(regexp_replace(coalesce(p.phone,''),'\D','','g'),length(digits))=digits
  and (p.birth_date is null or p.birth_date<=today-interval '18 years') order by p.created_at limit 1;
 if adult is null then
  insert into public.people(id,organization_id,unit_id,full_name,phone,journey_status,status) values(gen_random_uuid(),p_org,p_unit,btrim(p_data->>'guardianName'),btrim(p_data->>'phone'),'Visitante','active') returning id into adult;
 end if;
 insert into private.kids_guardians(organization_id,unit_id,profile_id,person_id,relationship,verification_note,can_pickup,status,approved_by,approved_at,valid_until,temporary,granted_by,created_by)
  values(p_org,p_unit,prof.id,adult,btrim(p_data->>'relationship'),'Cadastro rápido na recepção do Kids.',true,'approved',actor,clock_timestamp(),case when fresh then null else today end,not fresh,case when fresh then null else actor end,actor)
  on conflict(profile_id,person_id) do update set can_pickup=true,status='approved',approved_by=actor,approved_at=clock_timestamp(),temporary=case when private.kids_guardians.status='approved' then private.kids_guardians.temporary else true end,
   valid_until=case when private.kids_guardians.status='approved' and (private.kids_guardians.valid_until is null or private.kids_guardians.valid_until>=today) then private.kids_guardians.valid_until else today end,
   version=private.kids_guardians.version+1,updated_at=clock_timestamp()
  where private.kids_guardians.status<>'revoked';
 -- Um adulto revogado pela igreja não volta pela recepção.
 if not found then raise exception 'kids_guardian_revoked' using errcode='42501';end if;
 care:=btrim(coalesce(p_data->>'care',''));
 if fresh and care<>'' then insert into private.kids_care(profile_id,organization_id,unit_id,instructions,source) values(prof.id,p_org,p_unit,care,'Informado pelo responsável na recepção');end if;
 res:=jsonb_build_object('ok',true,'profileId',prof.id,'guardianId',adult,'temporary',not fresh);
 insert into private.kids_history(organization_id,unit_id,profile_id,person_id,actor_id,action,changed_fields) values(p_org,p_unit,prof.id,adult,actor,'kids.quick',array(select jsonb_object_keys(p_data)));
 insert into private.kids_requests(organization_id,actor_id,request_id,fingerprint,result) values(p_org,actor,p_request,sent,res);
 return res;
end $function$;
revoke all on function public.kids_quick_child(uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.kids_quick_child(uuid,uuid,uuid,jsonb) to authenticated;

-- Encerra agora as sessões antigas que ficaram abertas.
select private.kids_series_autoopen();
