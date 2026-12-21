import { getPaymentInterest } from "../helpers/Financials";
import type { LoanInfo } from "../Types";

/** Book one elapsed interval of a fixed-rate project loan, capped at final payoff. */
export function settleProjectLoan(
  loan: Pick<
    LoanInfo,
    "loanAmountLeft" | "loanMonthlyPayment" | "interestRate"
  >,
  ticksPerMonth: number,
) {
  const monthlyInterest = getPaymentInterest(
    loan.loanAmountLeft,
    loan.interestRate,
  );
  // The final interval only pays the principal still outstanding.
  const principal = Math.min(
    (loan.loanMonthlyPayment - monthlyInterest) / ticksPerMonth,
    loan.loanAmountLeft,
  );
  loan.loanAmountLeft -= principal;
  return { interest: monthlyInterest / ticksPerMonth, principal };
}
