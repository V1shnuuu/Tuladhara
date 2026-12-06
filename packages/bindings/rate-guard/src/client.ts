import {Evaluation, Error, Corridor} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

export interface Client {
  /**
   * `evaluate`, then refuse when the spread is wider than `max_spread_bps`.
   */
  check(args: { local: string; usdc_amount: bigint; candidate_local_minor: bigint; max_spread_bps: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Evaluation, Error>>>;
  corridor(args: { local: string }, options?: MethodOptions): Promise<AssembledTransaction<Corridor | null>>;
  /**
   * Read-only measurement of `candidate_local_minor` against the oracle.
   */
  evaluate(args: { local: string; usdc_amount: bigint; candidate_local_minor: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Evaluation, Error>>>;
  set_corridor(args: { admin: string | Address; local: string; minor_decimals: number; enabled: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAACAAAAAAAAAAQQ29ycmlkb3JEaXNhYmxlZAAAAGUAAAAAAAAADU9yYWNsZU1pc3NpbmcAAAAAAABmAAAAAAAAAAtPcmFjbGVTdGFsZQAAAABnAAAAAAAAABJPcmFjbGVQcmljZUludmFsaWQAAAAAAGgAAAAAAAAADUFtb3VudEludmFsaWQAAAAAAABpAAAAAAAAAA5TcHJlYWRFeGNlZWRlZAAAAAAAagAAAAAAAAAIT3ZlcmZsb3cAAABrAAAAAAAAAAhOb3RBZG1pbgAAAGw=", "AAAAAQAAAAAAAAAAAAAACENvcnJpZG9yAAAAAgAAAAAAAAAHZW5hYmxlZAAAAAABAAAAAAAAAA5taW5vcl9kZWNpbWFscwAAAAAABA==", "AAAAAAAAAEdgZXZhbHVhdGVgLCB0aGVuIHJlZnVzZSB3aGVuIHRoZSBzcHJlYWQgaXMgd2lkZXIgdGhhbiBgbWF4X3NwcmVhZF9icHNgLgAAAAAFY2hlY2sAAAAAAAAEAAAAAAAAAAVsb2NhbAAAAAAAABEAAAAAAAAAC3VzZGNfYW1vdW50AAAAAAsAAAAAAAAAFWNhbmRpZGF0ZV9sb2NhbF9taW5vcgAAAAAAAAsAAAAAAAAADm1heF9zcHJlYWRfYnBzAAAAAAALAAAAAQAAA+kAAAfQAAAACkV2YWx1YXRpb24AAAAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAIY29ycmlkb3IAAAABAAAAAAAAAAVsb2NhbAAAAAAAABEAAAABAAAD6AAAB9AAAAAIQ29ycmlkb3I=", "AAAAAAAAAERSZWFkLW9ubHkgbWVhc3VyZW1lbnQgb2YgYGNhbmRpZGF0ZV9sb2NhbF9taW5vcmAgYWdhaW5zdCB0aGUgb3JhY2xlLgAAAAhldmFsdWF0ZQAAAAMAAAAAAAAABWxvY2FsAAAAAAAAEQAAAAAAAAALdXNkY19hbW91bnQAAAAACwAAAAAAAAAVY2FuZGlkYXRlX2xvY2FsX21pbm9yAAAAAAAACwAAAAEAAAPpAAAH0AAAAApFdmFsdWF0aW9uAAAAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAMc2V0X2NvcnJpZG9yAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAVsb2NhbAAAAAAAABEAAAAAAAAADm1pbm9yX2RlY2ltYWxzAAAAAAAEAAAAAAAAAAdlbmFibGVkAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAJcmVmbGVjdG9yAAAAAAAAEwAAAAAAAAATbWF4X29yYWNsZV9hZ2Vfc2VjcwAAAAAGAAAAAA==", "AAAAAQAAADNPbmUgb3JhY2xlIG1lYXN1cmVtZW50IG9mIGEgY2FuZGlkYXRlIGxvY2FsIGFtb3VudC4AAAAAAAAAAApFdmFsdWF0aW9uAAAAAAAEAAAAAAAAABJvcmFjbGVfbG9jYWxfbWlub3IAAAAAAAsAAAAAAAAADG9yYWNsZV9wcmljZQAAAAsAAAAAAAAAEG9yYWNsZV90aW1lc3RhbXAAAAAGAAAAAAAAAApzcHJlYWRfYnBzAAAAAAAL"]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address; reflector: string | Address; max_oracle_age_secs: bigint }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    check : this.txFromJson<Result<Evaluation, Error>>,  corridor : this.txFromJson<Corridor | null>,  evaluate : this.txFromJson<Result<Evaluation, Error>>,  set_corridor : this.txFromJson<Result<null, Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}