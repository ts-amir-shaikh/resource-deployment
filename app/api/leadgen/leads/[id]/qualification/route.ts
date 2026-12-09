import { handle, ok, fail, parseBody, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { leadQualificationSchema } from '@/lib/validations';
import { saveQualification } from '@/lib/leadgen-board';
import { leadgen } from '@/lib/leadgen-api';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** M74: save what is known about the requirement. Partial is fine; the move to the board checks completeness. */
export async function PUT(req: Request, { params }: Ctx) {
  return handle(async () => {
    const viewer = await getViewer();
    const id = parseId(params.id);
    if (!id) return fail('Invalid lead id', 400);
    const { data, error } = await parseBody(req, leadQualificationSchema);
    if (error) return error;
    return leadgen(async () => ok(await saveQualification(viewer, id, data)));
  });
}
