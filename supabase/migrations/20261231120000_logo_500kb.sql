-- Logo da igreja/ministério: até 500 KB (antes 250 KB). Continua PNG válido, até 2.000 px por lado e 2 milhões de pixels.
-- Vale para a logo enviada pela Central (app, painel e relatórios) e para as logos de cada igreja no painel.
begin;
set local lock_timeout='5s';

create or replace function pg_temp.swap(p regprocedure, a text, b text) returns void language plpgsql as $f$
declare d text:=pg_get_functiondef(p);
begin
 if position(a in d)=0 then raise exception 'trecho não encontrado em %: %', p, left(a,90); end if;
 execute replace(d,a,b);
end $f$;

create or replace function private.valid_church_logo(p_logo text) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare b bytea; w bigint; h bigint;
begin
 if p_logo is null or p_logo='' then return true; end if;
 -- 512.000 bytes em base64 ocupam até 682.668 caracteres, mais o prefixo data:image/png;base64, (22).
 if octet_length(p_logo)>682700 or p_logo !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' then return false; end if;
 b:=decode(substr(p_logo,23),'base64');
 if octet_length(b) not between 45 and 512000 or encode(substring(b from 1 for 8),'hex')<>'89504e470d0a1a0a'
 or encode(substring(b from 9 for 8),'hex')<>'0000000d49484452'
 or encode(substring(b from octet_length(b)-11 for 12),'hex')<>'0000000049454e44ae426082' then return false; end if;
 w:=get_byte(b,16)::bigint*16777216+get_byte(b,17)*65536+get_byte(b,18)*256+get_byte(b,19);
 h:=get_byte(b,20)::bigint*16777216+get_byte(b,21)*65536+get_byte(b,22)*256+get_byte(b,23);
 return w between 1 and 2000 and h between 1 and 2000 and w*h<=2000000;
exception when others then return false;
end $$;

-- A Central envia a logo dentro do pedido: aumenta o tamanho aceito do pedido.
select pg_temp.swap('public.platform_app_identity(text,uuid,jsonb)',
 $$octet_length(p_data::text)>360000$$, $$octet_length(p_data::text)>720000$$);
commit;
