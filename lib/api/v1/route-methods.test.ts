import { describe, expect, it } from "vitest";
import { operationList } from "./contract";
import { apiV1RouteMethods } from "./route-methods";

describe("apiV1RouteMethods", () => {
  it("matches every method and path in operationList", () => {
    const expected = operationList.map(({ method, path }) => ({ method, path }));
    expect(apiV1RouteMethods).toEqual(expected);
  });
});
