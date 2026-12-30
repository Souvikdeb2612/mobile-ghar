import { expect, it } from "vitest";
import { stockValue } from "@/lib/stock-value";

it("keeps signed closing values and flags omitted balances", () => {
  expect(stockValue([{qty:1,value:120.12},{qty:-2,value:30.09},{qty:-3,value:null}])).toEqual({paise:9003,missing:1});
});
it("distinguishes unvalued stock from a reported zero", () => {
  expect(stockValue([{qty:-1,value:null}])).toEqual({paise:null,missing:1});
  expect(stockValue([{qty:1,value:0}])).toEqual({paise:0,missing:0});
});
