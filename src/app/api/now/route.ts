import { connection, NextResponse } from 'next/server';

// Server clock, so live match screens can line their clocks up.
export async function GET() {
  await connection(); // never prerender: the answer is the time of the request
  return NextResponse.json({ now: Date.now() }, { headers: { 'Cache-Control': 'no-store' } });
}
