import type { Poisha } from "./money";

export interface MonthlyStatementInput {
  openingBalancePoisha: Poisha;
  depositsPoisha: Poisha;
  refundsPoisha: Poisha;
  bazarCreditPoisha: Poisha;
  otherAdjustmentsNetPoisha: Poisha;
  duesPoisha: Poisha; // positive amount owed
  mealChargePoisha: Poisha; // includes guest meals
}

export interface MonthlyStatementBreakdown {
  openingBalancePoisha: Poisha;
  plus: {
    depositsPoisha: Poisha;
    refundsPoisha: Poisha;
    bazarCreditPoisha: Poisha;
    positiveAdjustmentsPoisha: Poisha;
    totalPoisha: Poisha;
  };
  minus: {
    mealChargePoisha: Poisha;
    duesPoisha: Poisha;
    negativeAdjustmentsPoisha: Poisha;
    bazarCreditReversalPoisha: Poisha;
    totalPoisha: Poisha;
  };
  monthNetPoisha: Poisha;
  closingBalancePoisha: Poisha;
}

/**
 * Pure Plus/Minus monthly statement math.
 * Invariant: closingBalancePoisha === openingBalancePoisha + plus.totalPoisha - minus.totalPoisha
 * equals computeBalances() up through the target month.
 */
export function buildMonthlyStatement(input: MonthlyStatementInput): MonthlyStatementBreakdown {
  const bazarPlus = input.bazarCreditPoisha > 0 ? input.bazarCreditPoisha : 0;
  const bazarMinus = input.bazarCreditPoisha < 0 ? -input.bazarCreditPoisha : 0;
  const posAdj = input.otherAdjustmentsNetPoisha > 0 ? input.otherAdjustmentsNetPoisha : 0;
  const negAdj = input.otherAdjustmentsNetPoisha < 0 ? -input.otherAdjustmentsNetPoisha : 0;

  const plusTotal = input.depositsPoisha + input.refundsPoisha + bazarPlus + posAdj;
  const minusTotal = input.mealChargePoisha + input.duesPoisha + negAdj + bazarMinus;
  const monthNetPoisha = plusTotal - minusTotal;
  const closingBalancePoisha = input.openingBalancePoisha + monthNetPoisha;

  return {
    openingBalancePoisha: input.openingBalancePoisha,
    plus: {
      depositsPoisha: input.depositsPoisha,
      refundsPoisha: input.refundsPoisha,
      bazarCreditPoisha: bazarPlus,
      positiveAdjustmentsPoisha: posAdj,
      totalPoisha: plusTotal,
    },
    minus: {
      mealChargePoisha: input.mealChargePoisha,
      duesPoisha: input.duesPoisha,
      negativeAdjustmentsPoisha: negAdj,
      bazarCreditReversalPoisha: bazarMinus,
      totalPoisha: minusTotal,
    },
    monthNetPoisha,
    closingBalancePoisha,
  };
}
