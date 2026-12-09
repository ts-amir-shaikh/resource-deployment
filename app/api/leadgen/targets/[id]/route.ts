import { handle, ok, fail, parseBody, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { targetStatusSchema } from '@/lib/validations';
import { setTargetStatus, targetTimeline } from '@/lib/leadgen-targets';
import { leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** The touches logged against one target, newest first. */
export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid target id', 400);
    return leadgen(async () => ok(await targetTimeline(viewer, id)));
  });
}

/** Park a target (with a reason) or reopen it. */
export async function PUT(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid target id', 400);
    const { data, error } = await parseBody(req, targetStatusSchema);
    if (error) return error;
    return leadgen(async () => ok(await setTargetStatus(viewer, id, data)));
  });
}
