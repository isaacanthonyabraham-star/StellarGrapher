import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/horizon", () => ({
  getTransaction: vi.fn(),
}));
vi.mock("@/lib/indexed-db", () => ({
  isIndexerConfigured: vi.fn(),
}));
vi.mock("@/lib/search", () => ({
  search: vi.fn(),
  classifySearchQuery: vi.fn(() => "text"),
  groupSearchHits: vi.fn(),
  searchHitsFromEvents: vi.fn(),
}));
vi.mock("@/lib/soroban", () => ({
  getContractWasmInfo: vi.fn(),
  getFullStorageEntries: vi.fn(),
  getInvocationReturnValue: vi.fn(),
  isRpcUnreachableError: vi.fn(),
  searchEvents: vi.fn(),
}));

import { GET as getMethodNotAllowed, POST as postSimulate } from "./contract/[id]/simulate/route";
import { GET as getSearch } from "./search/route";
import { GET as getStorageFull } from "./contract/[id]/storage/full/route";
import { GET as getTransaction } from "./tx/[hash]/route";
import { getTransaction as fetchTransaction } from "@/lib/horizon";
import { isIndexerConfigured } from "@/lib/indexed-db";
import { searchEvents } from "@/lib/soroban";

const request = (path: string) => new Request(`http://localhost${path}`);

async function expectStructuredError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await response.json();
  expect(body).toMatchObject({
    error: { code, message: expect.any(String) },
  });
  expect(Object.keys(body)).toEqual(["error"]);
  return JSON.stringify(body);
}

beforeEach(() => vi.clearAllMocks());

describe("structured route error contracts", () => {
  it("returns a structured 400 for malformed JSON requests", async () => {
    const contractId = `C${"A".repeat(55)}`;
    const response = await postSimulate(
      new Request(`http://localhost/api/contract/${contractId}/simulate`, {
        method: "POST",
        body: "{",
      }),
      { params: { id: contractId } }
    );

    await expectStructuredError(response, 400, "INVALID_JSON");
  });

  it("returns a structured 400 for missing search parameters", async () => {
    await expectStructuredError(await getSearch(request("/api/search")), 400, "MISSING_PARAMETER");
  });

  it("returns a structured 400 for invalid search parameters", async () => {
    await expectStructuredError(
      await getSearch(request(`/api/search?q=${"a".repeat(201)}`)),
      400,
      "INVALID_PARAMETER"
    );
  });

  it("returns a structured 404 when a transaction resource is missing", async () => {
    vi.mocked(fetchTransaction).mockRejectedValue(new Error("transaction absent"));
    const hash = "A".repeat(64);

    await expectStructuredError(
      await getTransaction(request(`/api/tx/${hash}`), { params: { hash } }),
      404,
      "TRANSACTION_NOT_FOUND"
    );
  });

  it("returns a structured error when the indexer is unavailable", async () => {
    vi.mocked(isIndexerConfigured).mockReturnValue(false);
    const contractId = `C${"A".repeat(55)}`;

    await expectStructuredError(
      await getStorageFull(request(`/api/contract/${contractId}/storage/full`), {
        params: { id: contractId },
      }),
      501,
      "INDEXER_NOT_CONFIGURED"
    );
  });

  it("returns a structured 405 for unsupported methods", async () => {
    await expectStructuredError(await getMethodNotAllowed(), 405, "METHOD_NOT_ALLOWED");
  });

  it("does not expose internal failure details in a structured 500", async () => {
    vi.mocked(searchEvents).mockRejectedValue(new Error("database.password=contract-test-secret"));

    const body = await expectStructuredError(
      await getSearch(request("/api/search?q=alice")),
      500,
      "INTERNAL_ERROR"
    );
    expect(body).not.toContain("contract-test-secret");
    expect(body).not.toMatch(/stack|password|rpc response/i);
  });
});
