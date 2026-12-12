import { readMarket } from "@/lib/oracle";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const reading = await readMarket();
  return reading
    ? Response.json(reading)
    : Response.json({ error: "unavailable" }, { status: 503 });
}
