import { handle, ok, fail, parseBody } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { bulkDeleteSchema } from '@/lib/validations';
import { bulkDelete } from '@/lib/leadgen-lifecycle';
import { leadgen } from '@/lib/leadgen-api';
import { LEADGEN_ENTITIES, type LeadgenEntity } from '@/lib/leadgen-rules';

export const dynamic = 'force-dynamic';

type Ctx = { params: { entity: string } };

/**
 * M75: permanently delete rows that are already deactivated. Admin only, and
 * enforced twice: lib/access.ts refuses every other role before this runs, and
 * bulkDelete() checks again.
 */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    if (!(LEADGEN_ENTITIES as readonly string[]).includes(params.entity)) return fail('Unknown record type', 404);
    const { data, error } = await parseBody(req, bulkDeleteSchema);
    if (error) return error;
    return leadgen(async () => ok(await bulkDelete(viewer, params.entity as LeadgenEntity, data)));
  });
}
