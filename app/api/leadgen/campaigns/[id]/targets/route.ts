import { handle, ok, fail, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { getCampaignDetail } from '@/lib/leadgen';
import { listTargets } from '@/lib/leadgen-targets';
import { idParam, leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** M72: the cold targets in a campaign that this viewer may see. */
export async function GET(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid campaign id', 400);
    if (!(await getCampaignDetail(viewer, id))) return fail('Campaign not found', 404);
    const sp = new URL(req.url).searchParams;
    return leadgen(async () =>
      ok(
        await listTargets(viewer, id, {
          status: sp.get('status') || undefined,
          q: sp.get('q') || undefined,
          ownerUserId: idParam(sp.get('owner')),
        }),
      ),
    );
  });
}
