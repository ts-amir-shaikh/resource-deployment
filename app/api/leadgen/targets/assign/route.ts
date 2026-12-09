import { handle, ok, parseBody } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { targetAssignSchema } from '@/lib/validations';
import { assignTargets } from '@/lib/leadgen-targets';
import { leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

/**
 * Give a batch of targets to one owner. A Leadgen head or Admin distributes;
 * rows that cannot move come back in `skipped` with a reason.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const viewer = await getViewer();
    const { data, error } = await parseBody(req, targetAssignSchema);
    if (error) return error;
    return leadgen(async () => ok(await assignTargets(viewer, data.ids, data.ownerUserId)));
  });
}
