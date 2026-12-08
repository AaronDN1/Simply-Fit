import { describe, expect, it } from "vitest";
import { runBillingCustomerWork } from "@/lib/billing-customer-queue";

describe("runBillingCustomerWork", () => {
  it("runs unrelated customers in parallel", async () => {
    const order: string[] = [];
    await Promise.all([
      runBillingCustomerWork("cus_a", async () => {
        order.push("a-start");
        await new Promise((r) => setTimeout(r, 30));
        order.push("a-end");
      }),
      runBillingCustomerWork("cus_b", async () => {
        order.push("b-start");
        order.push("b-end");
      }),
    ]);
    expect(order.indexOf("b-end")).toBeLessThan(order.indexOf("a-end"));
  });

  it("serializes work for the same customer", async () => {
    const order: string[] = [];
    await Promise.all([
      runBillingCustomerWork("cus_x", async () => {
        order.push("one-start");
        await new Promise((r) => setTimeout(r, 20));
        order.push("one-end");
      }),
      runBillingCustomerWork("cus_x", async () => {
        order.push("two-start");
        order.push("two-end");
      }),
    ]);
    expect(order).toEqual(["one-start", "one-end", "two-start", "two-end"]);
  });
});