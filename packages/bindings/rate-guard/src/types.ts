

    /**
 * Error Enum: Error
 */
export const Error = {
  101 : { message: "CorridorDisabled" },
  102 : { message: "OracleMissing" },
  103 : { message: "OracleStale" },
  104 : { message: "OraclePriceInvalid" },
  105 : { message: "AmountInvalid" },
  106 : { message: "SpreadExceeded" },
  107 : { message: "Overflow" },
  108 : { message: "NotAdmin" }
}

/**
 * Struct: Corridor
 */
export interface Corridor {
  enabled: boolean;
  minor_decimals: number;
}

/**
 * One oracle measurement of a candidate local amount.
 */
export interface Evaluation {
  oracle_local_minor: bigint;
  oracle_price: bigint;
  oracle_timestamp: bigint;
  spread_bps: bigint;
}
    
    