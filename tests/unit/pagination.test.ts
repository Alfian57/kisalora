import { describe, expect, it } from "vitest";
import {
  buildPageRange,
  clampPage,
  computePagination,
  paginateSlice,
  parsePageParam,
} from "@/lib/pagination";
import { browseHref } from "@/app/browse-url";

describe("lib/pagination", () => {
  it("parses valid page params and clamps unsafe inputs", () => {
    expect(parsePageParam(undefined)).toBe(1);
    expect(parsePageParam(null)).toBe(1);
    expect(parsePageParam("")).toBe(1);
    expect(parsePageParam("0")).toBe(1);
    expect(parsePageParam("-5")).toBe(1);
    expect(parsePageParam("abc")).toBe(1);
    expect(parsePageParam("3")).toBe(3);
    expect(parsePageParam(["4", "9"])).toBe(4);
    expect(parsePageParam("999999")).toBe(10_000);
    expect(parsePageParam(undefined, 2)).toBe(2);
  });

  it("clamps page numbers safely within [1, totalPages]", () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(-3, 5)).toBe(1);
    expect(clampPage(3, 5)).toBe(3);
    expect(clampPage(99, 5)).toBe(5);
    expect(clampPage(2, 0)).toBe(1);
    expect(clampPage(Number.NaN, 4)).toBe(1);
  });

  it("computes pagination metadata and slices arrays deterministically", () => {
    expect(computePagination(0, 1, 12)).toEqual({ page: 1, pageSize: 12, total: 0, totalPages: 1 });
    expect(computePagination(25, 2, 10)).toEqual({ page: 2, pageSize: 10, total: 25, totalPages: 3 });
    expect(computePagination(25, 9, 10)).toEqual({ page: 3, pageSize: 10, total: 25, totalPages: 3 });

    const data = Array.from({ length: 25 }, (_, i) => i + 1);
    const page2 = paginateSlice(data, 2, 10);
    expect(page2.items).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(page2.pagination).toEqual({ page: 2, pageSize: 10, total: 25, totalPages: 3 });

    const overflow = paginateSlice(data, 10, 10);
    expect(overflow.items).toEqual([21, 22, 23, 24, 25]);
    expect(overflow.pagination.page).toBe(3);
  });

  it("builds standard 7-slot page ranges with ellipsis for large page counts", () => {
    expect(buildPageRange(1, 1)).toEqual([1]);
    expect(buildPageRange(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(buildPageRange(1, 20)).toEqual([1, 2, 3, 4, 5, "ellipsis", 20]);
    expect(buildPageRange(4, 20)).toEqual([1, 2, 3, 4, 5, "ellipsis", 20]);
    expect(buildPageRange(10, 20)).toEqual([1, "ellipsis", 9, 10, 11, "ellipsis", 20]);
    expect(buildPageRange(17, 20)).toEqual([1, "ellipsis", 16, 17, 18, 19, 20]);
    expect(buildPageRange(20, 20)).toEqual([1, "ellipsis", 16, 17, 18, 19, 20]);
  });

  it("builds compact 5-slot page ranges for narrow panels", () => {
    expect(buildPageRange(2, 5, true)).toEqual([1, 2, 3, 4, 5]);
    expect(buildPageRange(1, 20, true)).toEqual([1, 2, 3, "ellipsis", 20]);
    expect(buildPageRange(2, 20, true)).toEqual([1, 2, 3, "ellipsis", 20]);
    expect(buildPageRange(10, 20, true)).toEqual([1, "ellipsis", 10, "ellipsis", 20]);
    expect(buildPageRange(19, 20, true)).toEqual([1, "ellipsis", 18, 19, 20]);
    expect(buildPageRange(20, 20, true)).toEqual([1, "ellipsis", 18, 19, 20]);
  });

  it("preserves sibling query parameters and resets page/cursor when resetCursor is true", () => {
    expect(browseHref("/id/studio", "q=forest&sort=recent&page=3&cursor=abc", { layout: "list" }, false))
      .toBe("/id/studio?q=forest&sort=recent&page=3&cursor=abc&layout=list");
    expect(browseHref("/id/studio", "q=forest&sort=recent&page=3&cursor=abc", { sort: "name" }, true))
      .toBe("/id/studio?q=forest&sort=name");
    expect(browseHref("/id/studio", "q=forest&page=2", { page: null }, false))
      .toBe("/id/studio?q=forest");
  });
});
