import { z } from "zod";

const apiError = z.object({ error: z.object({ code: z.string() }) });

export async function requestError(response: Response) {
  try {
    const parsed = apiError.safeParse(await response.json());
    return parsed.success ? parsed.data.error.code : "";
  } catch {
    return "";
  }
}
