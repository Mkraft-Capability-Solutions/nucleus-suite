import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/server/platform/access";
import { collection, fail, HttpError, ok, rejectCrossOrigin, requestIdFrom, requireIdempotencyKey, requireVersion } from "@/server/platform/http";
import type { DeskKind } from "@/lib/travel-expense/workflow";
import { actOn, saveClaim, saveTravel, uploadReceipt } from "./commands";
import { deskContext, exportClaimsCsv, listClaims, listTravel } from "./service";

/**
 * HTTP layer of the travel & expense desk (`/api/v1/travel-expense/**`): authenticate, read headers and the body,
 * call the service, render the envelope. No business rule lives here.
 */

const TYPE: Readonly<Record<DeskKind, string>> = { travel: "travel-request", claim: "expense-claim" };
const BASE: Readonly<Record<DeskKind, string>> = { travel: "/api/v1/travel-expense/travel", claim: "/api/v1/travel-expense/claims" };

async function body(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The request body must be JSON." });
  });
}

function assertId(id: string): void {
  if (!z.guid().safeParse(id).success) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The record was not found." });
}

export async function handleContext(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const data = await deskContext(access);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function handleList(request: Request, kind: DeskKind): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    if (kind === "travel") {
      const page = await listTravel(access, params);
      return collection({ type: TYPE.travel, items: page.items, requestId, self: BASE.travel, nextCursor: page.nextCursor, meta: page.meta });
    }
    const page = await listClaims(access, params);
    return collection({ type: TYPE.claim, items: page.items, requestId, self: BASE.claim, nextCursor: page.nextCursor, meta: page.meta });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function handleCreate(request: Request, kind: DeskKind): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const input = await body(request);
    const view = kind === "travel" ? await saveTravel(access, input, key, requestId) : await saveClaim(access, input, key, requestId);
    return ok({ type: TYPE[kind], id: view.id, version: view.version, attributes: view, requestId, self: `${BASE[kind]}/${view.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** POST /{id}/{action}: `edit` replaces a draft or returned record; every other action is a state transition. */
export async function handleAction(request: Request, kind: DeskKind, id: string, action: string): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    assertId(id);
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const version = requireVersion(request.headers);
    const input = await body(request);
    const existing = { id, version };
    const view = action === "edit"
      ? kind === "travel" ? await saveTravel(access, input, key, requestId, existing) : await saveClaim(access, input, key, requestId, existing)
      : await actOn(access, kind, id, action, version, input, key, requestId);
    return ok({ type: TYPE[kind], id: view.id, version: view.version, attributes: view, requestId, self: `${BASE[kind]}/${view.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function handleClaimsExport(request: Request): Promise<NextResponse | Response> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const file = await exportClaimsCsv(access, new URL(request.url).searchParams);
    return new Response(file.body, {
      headers: {
        "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${file.fileName}"`,
        "cache-control": "no-store", "x-request-id": requestId,
      },
    });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function handleReceiptUpload(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const result = await uploadReceipt(access, await body(request), key, requestId);
    return ok({ type: "expense-receipt", id: result.id, version: 1, attributes: result, requestId, self: `/api/v1/travel-expense/receipts/${result.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
