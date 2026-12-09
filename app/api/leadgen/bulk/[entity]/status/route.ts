import { handle, ok, fail, parseBody } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { bulkStatusSchema } from '@/lib/validations';
import { bulkStatus } from '@/lib/leadgen-lifecycle';
import { leadgen } from '@/lib/leadgen-api';
import { LEADGEN_ENTITIES, type LeadgenEntity } from '@/lib/leadgen-rules';

export const dynamic = 'force-dynamic';

type Ctx = { params: { entity: string } };

/**
 * M75: deactivate or reactivate campaigns, prospects, leads or targets: one id
 * or many, same path. Admin and the Leadgen head only (row scope applies).
 * Always answers 200 with { done, skipped, missing }; `dryRun` previews.
 */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    if (!(LEADGEN_ENTITIES as readonly string[]).includes(params.entity)) return fail('Unknown record type', 404);
    const { data, error } = await parseBody(req, bulkStatusSchema);
    if (error) return error;
    return leadgen(async () => ok(await bulkStatus(viewer, params.entity as LeadgenEntity, data)));
  });
}
