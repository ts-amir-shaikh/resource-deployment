import { handle, ok, fail, parseBody, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { targetTouchSchema } from '@/lib/validations';
import { logTouch } from '@/lib/leadgen-targets';
import { leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** Log one outreach touch (call, email, LinkedIn or WhatsApp) on a cold target. */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid target id', 400);
    const { data, error } = await parseBody(req, targetTouchSchema);
    if (error) return error;
    return leadgen(async () => ok(await logTouch(viewer, id, data), 201));
  });
}
