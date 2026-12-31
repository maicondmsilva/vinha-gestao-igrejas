-- Logo: PNG de até 500 KB é aceito; acima disso, recusado.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- PNG sintético: assinatura + IHDR (100x100) + bloco de preenchimento + IEND, com o tamanho total pedido.
create function pg_temp.png(total int) returns text language sql as $$
 select 'data:image/png;base64,'||translate(encode(
  decode('89504e470d0a1a0a0000000d494844520000006400000064080600000000000000','hex')
  ||decode(repeat('00',total-33-12),'hex')
  ||decode('0000000049454e44ae426082','hex'),'base64'),E'\n','')
$$;
select ok(private.valid_church_logo(pg_temp.png(1000)),'logo pequena aceita');
select ok(private.valid_church_logo(pg_temp.png(400000)),'logo de 400 KB aceita');
select ok(private.valid_church_logo(pg_temp.png(512000)),'logo de 500 KB aceita');
select ok(not private.valid_church_logo(pg_temp.png(600000)),'logo acima de 500 KB recusada');
select ok(not private.valid_church_logo('data:image/png;base64,AAAA'),'arquivo que não é PNG recusado');
select ok(position('720000' in pg_get_functiondef('public.platform_app_identity(text,uuid,jsonb)'::regprocedure))>0,'Central aceita o pedido com a logo maior');
select * from finish();
rollback;
