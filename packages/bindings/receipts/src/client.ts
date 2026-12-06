import {Receipt, Error, CorridorStats, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  get(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Receipt, Error>>>;
  stats(args: { local: string }, options?: MethodOptions): Promise<AssembledTransaction<CorridorStats>>;
  /**
   * Ids of the most recent receipts for a corridor, oldest first (max 50).
   */
  recent(args: { local: string }, options?: MethodOptions): Promise<AssembledTransaction<Array<bigint>>>;
  record(args: { receipt: Receipt }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Bind the only address allowed to write receipts. Callable once.
   */
  set_writer(args: { admin: string | Address; writer: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABgAAAAAAAAAITm90QWRtaW4AAADJAAAAAAAAABBXcml0ZXJBbHJlYWR5U2V0AAAAygAAAAAAAAAMV3JpdGVyTm90U2V0AAAAywAAAAAAAAAQRHVwbGljYXRlUmVjZWlwdAAAAMwAAAAAAAAACE5vdEZvdW5kAAAAzQAAAAAAAAAIT3ZlcmZsb3cAAADO", "AAAABQAAAAAAAAAAAAAACFJlY29yZGVkAAAAAQAAAAdyZWNlaXB0AAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAAFbG9jYWwAAAAAAAARAAAAAAAAAAA=", "AAAAAAAAAAAAAAADZ2V0AAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAfQAAAAB1JlY2VpcHQAAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAFc3RhdHMAAAAAAAABAAAAAAAAAAVsb2NhbAAAAAAAABEAAAABAAAH0AAAAA1Db3JyaWRvclN0YXRzAAAA", "AAAAAAAAAEZJZHMgb2YgdGhlIG1vc3QgcmVjZW50IHJlY2VpcHRzIGZvciBhIGNvcnJpZG9yLCBvbGRlc3QgZmlyc3QgKG1heCA1MCkuAAAAAAAGcmVjZW50AAAAAAABAAAAAAAAAAVsb2NhbAAAAAAAABEAAAABAAAD6gAAAAY=", "AAAAAAAAAAAAAAAGcmVjb3JkAAAAAAABAAAAAAAAAAdyZWNlaXB0AAAAB9AAAAAHUmVjZWlwdAAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAD9CaW5kIHRoZSBvbmx5IGFkZHJlc3MgYWxsb3dlZCB0byB3cml0ZSByZWNlaXB0cy4gQ2FsbGFibGUgb25jZS4AAAAACnNldF93cml0ZXIAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAGd3JpdGVyAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAA=", "AAAAAQAAAAAAAAAAAAAAB1JlY2VpcHQAAAAACwAAAAAAAAAFYmFzaXMAAAAAAAfQAAAADURlbGl2ZXJ5QmFzaXMAAAAAAAAAAAAAFWRlbGl2ZXJlZF9sb2NhbF9taW5vcgAAAAAAAAsAAAAAAAAADGZpbmFsaXplZF9hdAAAAAYAAAAAAAAAAmlkAAAAAAAGAAAAAAAAAAVsb2NhbAAAAAAAABEAAAAAAAAAEW9yYWNsZV9sb2NhbF9vcGVuAAAAAAAACwAAAAAAAAAQcGFpZF9sb2NhbF9taW5vcgAAAAsAAAAAAAAAEnF1b3RlZF9sb2NhbF9taW5vcgAAAAAACwAAAAAAAAAPc3ByZWFkX29wZW5fYnBzAAAAAAsAAAAAAAAAD3NwcmVhZF9wYWlkX2JwcwAAAAALAAAAAAAAAAt1c2RjX2Ftb3VudAAAAAAL", "AAAAAQAAAAAAAAAAAAAADUNvcnJpZG9yU3RhdHMAAAAAAAADAAAAAAAAAAVjb3VudAAAAAAAAAYAAAAAAAAAE3NwcmVhZF93ZWlnaHRlZF9zdW0AAAAACwAAAAAAAAAKdG90YWxfdXNkYwAAAAAACw==", "AAAAAgAAAAAAAAAAAAAADURlbGl2ZXJ5QmFzaXMAAAAAAAADAAAAAAAAAAAAAAAJUmVjaXBpZW50AAAAAAAAAAAAAAAAAAAKT3B0aW1pc3RpYwAAAAAAAAAAAAAAAAAHQXJiaXRlcgA="]),
      options
    );
  }

   static deploy<T = Client>(args: { admin: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    get : this.txFromJson<Result<Receipt, Error>>,  stats : this.txFromJson<CorridorStats>,  recent : this.txFromJson<Array<bigint>>,  record : this.txFromJson<Result<null, Error>>,  set_writer : this.txFromJson<Result<null, Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "Recorded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  recordedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Recorded", topicValues);
  }
}