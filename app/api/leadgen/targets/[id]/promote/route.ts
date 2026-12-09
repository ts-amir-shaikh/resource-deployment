import { handle, ok, fail, parseBody, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { targetPromoteSchema } from '@/lib/validations';
import { promoteTarget } from '@/lib/leadgen-targets';
import { leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/**
 * Promote a cold target to a prospect after a positive response. A 409 with
 * `duplicates` means a company of that name already exists: retry with
 * `attachProspectId` to join it, or `confirmNew` to create a new prospect.
 */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid target id', 400);
    const { data, error } = await parseBody(req, targetPromoteSchema);
    if (error) return error;
    return leadgen(async () => ok(await promoteTarget(viewer, id, data), 201));
  });
}
