import {authorizeSupabaseChurch} from '../../../lib/supabase/church-access';
import {db} from '../../../lib/supabase/operations';
import {boundedBody, uuidPattern} from '../../../lib/private-files';
import {receptionError} from '../../../../shared/kids-reception';

// Kids › Cadastro rápido na recepção: criança e responsável em um passo. O banco (kids_quick_child) confere o acesso e as regras.
const json = (data: unknown, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'private, no-store'}});

export async function POST(request: Request) {
  let body: {requestId?: unknown; data?: unknown};
  try {
    body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 8000)));
    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data) || typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId))
      throw Error();
  } catch {
    return json({error: 'Formato inválido.'}, 400);
  }
  try {
    const a = await authorizeSupabaseChurch(request, 'units.read');
    if (!a || a.response) return a?.response || json({error: 'Serviço indisponível.'}, 503);
    const unit = new URL(request.url).searchParams.get('unit') || '';
    if (!uuidPattern.test(unit)) return json({error: 'Selecione uma igreja.'}, 400);
    if (!a.access!.membership.units.some((u) => u.id === unit)) return json({error: 'Igreja sem acesso.'}, 403);
    const r = await db(request).rpc('kids_quick_child', {
      p_org: a.access!.membership.organization_id,
      p_unit: unit,
      p_request: body.requestId,
      p_data: body.data as Record<string, unknown>,
    });
    if (r.error)
      return json(
        {error: receptionError(r.error.message)},
        /denied|revoked|supervision/.test(r.error.message) ? 403 : /duplicate|conflict/.test(r.error.message) ? 409 : 400,
      );
    return json(r.data);
  } catch {
    return json({error: 'Conexão interrompida.'}, 503);
  }
}
