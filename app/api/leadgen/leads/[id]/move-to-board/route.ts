import { handle, ok, fail, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { moveLeadToBoard } from '@/lib/leadgen-board';
import { leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/**
 * M74: move a qualified lead to the pipeline board. 422 with `gaps` when the
 * qualification is incomplete. The TA is assigned afterwards by Admin.
 */
export async function POST(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid lead id', 400);
    return leadgen(async () => ok(await moveLeadToBoard(viewer, id), 201));
  });
}
