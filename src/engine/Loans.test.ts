import { settleProjectLoan } from "./Loans";

const TICKS_PER_MONTH = 20;

describe("settleProjectLoan", () => {
  it("books one interval's interest and principal and reduces the balance", () => {
    const loan = {
      loanAmountLeft: 1_200_000,
      loanMonthlyPayment: 20_000,
      interestRate: 0.12,
    };
    const { interest, principal } = settleProjectLoan(loan, TICKS_PER_MONTH);
    // 1% a month on 1.2M is 12,000 of the 20,000 payment, shared across the month's intervals.
    expect(interest).toBeCloseTo(12_000 / TICKS_PER_MONTH, 6);
    expect(principal).toBeCloseTo(8_000 / TICKS_PER_MONTH, 6);
    expect(loan.loanAmountLeft).toBeCloseTo(1_200_000 - principal, 6);
  });

  it("collects one monthly payment across a month's intervals, not one per interval", () => {
    const loan = {
      loanAmountLeft: 500_000,
      loanMonthlyPayment: 10_000,
      interestRate: 0.06,
    };
    let paid = 0;
    for (let i = 0; i < TICKS_PER_MONTH; i++) {
      const { interest, principal } = settleProjectLoan(loan, TICKS_PER_MONTH);
      paid += interest + principal;
    }
    // Interest eases as principal falls within the month, so the total only approaches the
    // scheduled payment; collecting it at every interval would book twenty times as much.
    expect(Math.abs(paid / loan.loanMonthlyPayment - 1)).toBeLessThan(0.01);
  });

  it("pays only the outstanding principal in the final interval", () => {
    const loan = {
      loanAmountLeft: 50,
      loanMonthlyPayment: 10_000,
      interestRate: 0.06,
    };
    const { interest, principal } = settleProjectLoan(loan, TICKS_PER_MONTH);
    expect(principal).toBe(50);
    expect(loan.loanAmountLeft).toBe(0);
    expect(interest).toBeCloseTo((50 * 0.005) / TICKS_PER_MONTH, 9);
  });

  it("repays principal alone on an interest-free loan", () => {
    const loan = {
      loanAmountLeft: 100_000,
      loanMonthlyPayment: 4_000,
      interestRate: 0,
    };
    const { interest, principal } = settleProjectLoan(loan, TICKS_PER_MONTH);
    expect(interest).toBe(0);
    expect(principal).toBe(4_000 / TICKS_PER_MONTH);
    expect(loan.loanAmountLeft).toBe(100_000 - 4_000 / TICKS_PER_MONTH);
  });
});
