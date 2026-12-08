import { describe, expect, it } from "vitest";
import { neutralise, toCsv } from "@/modules/analytics/csv";

describe("CSV formula protection (NFR-08)", () => {
  it.each(["=SUM(A1:A9)", "+254700", "-1+1", "@cmd", "\t=1", "\r=1"])("neutralises %j", (text) => {
    expect(neutralise(text)).toBe(`'${text}`);
  });

  it("leaves ordinary text alone", () => {
    expect(neutralise("Great service = fast")).toBe("Great service = fast");
    expect(neutralise("")).toBe("");
  });

  it("quotes text, doubles quotes, writes numbers bare and nulls empty, with a BOM and CRLF", () => {
    expect(toCsv([["a", 'say "hi"', 3, null, "=1+1"], ["line\nbreak", -2, 0, "x,y", "@a"]])).toBe(
      '﻿"a","say ""hi""",3,,"\'=1+1"\r\n"line\nbreak",-2,0,"x,y","\'@a"\r\n',
    );
  });
});
