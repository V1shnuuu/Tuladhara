import {Remittance, Error, Config, ContractEvent} from './types.js';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  get(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Remittance, Error>>>;
  /**
   * Sender moves exactly `usdc_amount` into the escrow; starts the pay window.
   */
  fund(args: { sender: string | Address; id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  open(args: { sender: string | Address; recipient: string | Address; local: string; usdc_amount: bigint; quoted_local_minor: bigint; max_spread_bps: bigint; guaranteed_min_local_minor: bigint; quote_expires_at: bigint; gaian_quote_id: string }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  count(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  config(options?: MethodOptions): Promise<AssembledTransaction<Config>>;
  /**
   * Arbiter splits a disputed escrow between sender and operator.
   */
  resolve(args: { arbiter: string | Address; id: bigint; to_sender: bigint; to_operator: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Release escrow to the operator after attested delivery; write the receipt.
   */
  finalize(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Operator reports the fiat payout. The paid amount is re-checked against
   * the oracle at payment time; the order id is recorded as escrow evidence.
   */
  mark_paid(args: { operator: string | Address; id: bigint; gaian_order_id: string; paid_local_minor: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Deploy this remittance's escrow from the pinned Trustless Work wasm
   * and initialize it with the fixed role layout.
   */
  attach_escrow(args: { operator: string | Address; id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  /**
   * Anyone may return the sender's funds once the pay window has closed
   * without a payout.
   */
  refund_unpaid(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Recipient states what arrived. At or above the guarantee: Delivered.
   * Below: the escrow goes to dispute.
   */
  attest_delivery(args: { recipient: string | Address; id: bigint; delivered_local_minor: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Anyone may return the sender's funds when the arbiter has not resolved a dispute in time,
   * so a missing arbiter cannot lock them.
   */
  refund_disputed(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * Release optimistically once the challenge window passes in silence.
   */
  finalize_unchallenged(args: { id: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAABQAAAAAAAAAAAAAABFBhaWQAAAABAAAABHBhaWQAAAACAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAAAmF0AAAAAAAGAAAAAAAAAAA=", "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAEQAAAAAAAAAIQmFkU3RhdGUAAAEtAAAAAAAAAAlOb3RTZW5kZXIAAAAAAAEuAAAAAAAAAAxOb3RSZWNpcGllbnQAAAEvAAAAAAAAAAtOb3RPcGVyYXRvcgAAAAEwAAAAAAAAAApOb3RBcmJpdGVyAAAAAAExAAAAAAAAAAxRdW90ZUV4cGlyZWQAAAEyAAAAAAAAAA1BbW91bnRPdmVyQ2FwAAAAAAABMwAAAAAAAAANQW1vdW50SW52YWxpZAAAAAAAATQAAAAAAAAAEE9yZGVyQWxyZWFkeVVzZWQAAAE1AAAAAAAAAA9QYXlXaW5kb3dDbG9zZWQAAAABNgAAAAAAAAANUGF5V2luZG93T3BlbgAAAAAAATcAAAAAAAAAE0NoYWxsZW5nZVdpbmRvd09wZW4AAAABOAAAAAAAAAAOQmVsb3dHdWFyYW50ZWUAAAAAATkAAAAAAAAAElJlc29sdXRpb25NaXNtYXRjaAAAAAABOgAAAAAAAAAITm90Rm91bmQAAAE7AAAAAAAAAAhPdmVyZmxvdwAAATwAAAAAAAAAEURpc3B1dGVXaW5kb3dPcGVuAAAAAAABPQ==", "AAAAAQAAAMxEZXBsb3ltZW50IGNvbmZpZ3VyYXRpb24uIEVzY3JvdyBgYWRtaW5gIGFuZCBgcGxhdGZvcm1gIHJvbGVzIGFyZSBnaXZlbiB0bwp0aGUgcmVjZWlwdHMgY29udHJhY3QsIHdoaWNoIGhhcyBubyBjb2RlIHBhdGggdGhhdCBjYWxscyBhbiBlc2Nyb3csIHNvIG5vCmtleSBjYW4gYWx0ZXIgYW4gZXNjcm93IGFmdGVyIGl0IGlzIGRlcGxveWVkIChBRFItMDA0KS4AAAAAAAAABkNvbmZpZwAAAAAACwAAAAAAAAAHYXJiaXRlcgAAAAATAAAAAAAAABVjaGFsbGVuZ2Vfd2luZG93X3NlY3MAAAAAAAAGAAAAAAAAAAxlc2Nyb3dfYWdlbnQAAAATAAAAAAAAABBlc2Nyb3dfd2FzbV9oYXNoAAAD7gAAACAAAAAAAAAAD21heF91c2RjX2Ftb3VudAAAAAALAAAAAAAAAAhvcGVyYXRvcgAAABMAAAAAAAAAD3BheV93aW5kb3dfc2VjcwAAAAAGAAAAAAAAAApyYXRlX2d1YXJkAAAAAAATAAAAAAAAAAhyZWNlaXB0cwAAABMAAAAAAAAAFXRydXN0bGVzc193b3JrX2ZlZV90bwAAAAAAABMAAAAAAAAABHVzZGMAAAAT", "AAAABQAAAAAAAAAAAAAABkZ1bmRlZAAAAAAAAQAAAAZmdW5kZWQAAAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAA==", "AAAABQAAAAAAAAAAAAAABk9wZW5lZAAAAAAAAQAAAAZvcGVuZWQAAAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAA==", "AAAABQAAAAAAAAAAAAAACERpc3B1dGVkAAAAAQAAAAhkaXNwdXRlZAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAA==", "AAAABQAAAAAAAAAAAAAACFJlZnVuZGVkAAAAAQAAAAhyZWZ1bmRlZAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAA==", "AAAABQAAAAAAAAAAAAAACFJlc29sdmVkAAAAAQAAAAhyZXNvbHZlZAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAACYXQAAAAAAAYAAAAAAAAAAA==", "AAAABQAAAAAAAAAAAAAACURlbGl2ZXJlZAAAAAAAAAEAAAAJZGVsaXZlcmVkAAAAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAJhdAAAAAAABgAAAAAAAAAA", "AAAABQAAAAAAAAAAAAAACUZpbmFsaXplZAAAAAAAAAEAAAAJZmluYWxpemVkAAAAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAJhdAAAAAAABgAAAAAAAAAA", "AAAAAQAAAAAAAAAAAAAAClJlbWl0dGFuY2UAAAAAABUAAAAAAAAAEmNoYWxsZW5nZV9kZWFkbGluZQAAAAAABgAAAAAAAAAJY2xvc2VkX2F0AAAAAAAABgAAAAAAAAAVZGVsaXZlcmVkX2xvY2FsX21pbm9yAAAAAAAACwAAAAAAAAAGZXNjcm93AAAAAAPoAAAAEwAAAAAAAAAOZ2FpYW5fb3JkZXJfaWQAAAAAA+gAAAAQAAAAAAAAAA5nYWlhbl9xdW90ZV9pZAAAAAAAEAAAAAAAAAAaZ3VhcmFudGVlZF9taW5fbG9jYWxfbWlub3IAAAAAAAsAAAAAAAAAAmlkAAAAAAAGAAAAAAAAAAVsb2NhbAAAAAAAABEAAAAAAAAADm1heF9zcHJlYWRfYnBzAAAAAAALAAAAAAAAAAlvcGVuZWRfYXQAAAAAAAAGAAAAAAAAABFvcmFjbGVfbG9jYWxfb3BlbgAAAAAAAAsAAAAAAAAAEHBhaWRfbG9jYWxfbWlub3IAAAALAAAAAAAAAAxwYXlfZGVhZGxpbmUAAAAGAAAAAAAAABJxdW90ZWRfbG9jYWxfbWlub3IAAAAAAAsAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAPc3ByZWFkX29wZW5fYnBzAAAAAAsAAAAAAAAAD3NwcmVhZF9wYWlkX2JwcwAAAAALAAAAAAAAAAVzdGF0ZQAAAAAAB9AAAAAFU3RhdGUAAAAAAAAAAAAAC3VzZGNfYW1vdW50AAAAAAs=", "AAAABQAAAAAAAAAAAAAAC0VzY3Jvd1JlYWR5AAAAAAEAAAAMZXNjcm93X3JlYWR5AAAAAgAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAJhdAAAAAAABgAAAAAAAAAA", "AAAAAAAAAAAAAAADZ2V0AAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAfQAAAAClJlbWl0dGFuY2UAAAAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAEpTZW5kZXIgbW92ZXMgZXhhY3RseSBgdXNkY19hbW91bnRgIGludG8gdGhlIGVzY3Jvdzsgc3RhcnRzIHRoZSBwYXkgd2luZG93LgAAAAAABGZ1bmQAAAACAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAEb3BlbgAAAAkAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAAFbG9jYWwAAAAAAAARAAAAAAAAAAt1c2RjX2Ftb3VudAAAAAALAAAAAAAAABJxdW90ZWRfbG9jYWxfbWlub3IAAAAAAAsAAAAAAAAADm1heF9zcHJlYWRfYnBzAAAAAAALAAAAAAAAABpndWFyYW50ZWVkX21pbl9sb2NhbF9taW5vcgAAAAAACwAAAAAAAAAQcXVvdGVfZXhwaXJlc19hdAAAAAYAAAAAAAAADmdhaWFuX3F1b3RlX2lkAAAAAAAQAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAFY291bnQAAAAAAAAAAAAAAQAAAAY=", "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=", "AAAAAAAAAD1BcmJpdGVyIHNwbGl0cyBhIGRpc3B1dGVkIGVzY3JvdyBiZXR3ZWVuIHNlbmRlciBhbmQgb3BlcmF0b3IuAAAAAAAAB3Jlc29sdmUAAAAABAAAAAAAAAAHYXJiaXRlcgAAAAATAAAAAAAAAAJpZAAAAAAABgAAAAAAAAAJdG9fc2VuZGVyAAAAAAAACwAAAAAAAAALdG9fb3BlcmF0b3IAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAEpSZWxlYXNlIGVzY3JvdyB0byB0aGUgb3BlcmF0b3IgYWZ0ZXIgYXR0ZXN0ZWQgZGVsaXZlcnk7IHdyaXRlIHRoZSByZWNlaXB0LgAAAAAACGZpbmFsaXplAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAJBPcGVyYXRvciByZXBvcnRzIHRoZSBmaWF0IHBheW91dC4gVGhlIHBhaWQgYW1vdW50IGlzIHJlLWNoZWNrZWQgYWdhaW5zdAp0aGUgb3JhY2xlIGF0IHBheW1lbnQgdGltZTsgdGhlIG9yZGVyIGlkIGlzIHJlY29yZGVkIGFzIGVzY3JvdyBldmlkZW5jZS4AAAAJbWFya19wYWlkAAAAAAAABAAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAAAAAAJpZAAAAAAABgAAAAAAAAAOZ2FpYW5fb3JkZXJfaWQAAAAAABAAAAAAAAAAEHBhaWRfbG9jYWxfbWlub3IAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABmNvbmZpZwAAAAAH0AAAAAZDb25maWcAAAAAAAA=", "AAAAAAAAAHFEZXBsb3kgdGhpcyByZW1pdHRhbmNlJ3MgZXNjcm93IGZyb20gdGhlIHBpbm5lZCBUcnVzdGxlc3MgV29yayB3YXNtCmFuZCBpbml0aWFsaXplIGl0IHdpdGggdGhlIGZpeGVkIHJvbGUgbGF5b3V0LgAAAAAAAA1hdHRhY2hfZXNjcm93AAAAAAAAAgAAAAAAAAAIb3BlcmF0b3IAAAATAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAEwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAFVBbnlvbmUgbWF5IHJldHVybiB0aGUgc2VuZGVyJ3MgZnVuZHMgb25jZSB0aGUgcGF5IHdpbmRvdyBoYXMgY2xvc2VkCndpdGhvdXQgYSBwYXlvdXQuAAAAAAAADXJlZnVuZF91bnBhaWQAAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAGdSZWNpcGllbnQgc3RhdGVzIHdoYXQgYXJyaXZlZC4gQXQgb3IgYWJvdmUgdGhlIGd1YXJhbnRlZTogRGVsaXZlcmVkLgpCZWxvdzogdGhlIGVzY3JvdyBnb2VzIHRvIGRpc3B1dGUuAAAAAA9hdHRlc3RfZGVsaXZlcnkAAAAAAwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAACaWQAAAAAAAYAAAAAAAAAFWRlbGl2ZXJlZF9sb2NhbF9taW5vcgAAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAIBBbnlvbmUgbWF5IHJldHVybiB0aGUgc2VuZGVyJ3MgZnVuZHMgd2hlbiB0aGUgYXJiaXRlciBoYXMgbm90IHJlc29sdmVkIGEgZGlzcHV0ZSBpbiB0aW1lLApzbyBhIG1pc3NpbmcgYXJiaXRlciBjYW5ub3QgbG9jayB0aGVtLgAAAA9yZWZ1bmRfZGlzcHV0ZWQAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAENSZWxlYXNlIG9wdGltaXN0aWNhbGx5IG9uY2UgdGhlIGNoYWxsZW5nZSB3aW5kb3cgcGFzc2VzIGluIHNpbGVuY2UuAAAAABVmaW5hbGl6ZV91bmNoYWxsZW5nZWQAAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAgAAADVPbi1jaGFpbiByZW1pdHRhbmNlIHN0YXRlIG1hY2hpbmUgKHNwZWMgc2VjdGlvbiAzLjMpLgAAAAAAAAAAAAAFU3RhdGUAAAAAAAAJAAAAAAAAAAAAAAAGT3BlbmVkAAAAAAAAAAAAAAAAAAtFc2Nyb3dSZWFkeQAAAAAAAAAAAAAAAAZGdW5kZWQAAAAAAAAAAAAAAAAABFBhaWQAAAAAAAAAAAAAAAlEZWxpdmVyZWQAAAAAAAAAAAAAAAAAAAhEaXNwdXRlZAAAAAAAAAAAAAAACUZpbmFsaXplZAAAAAAAAAAAAAAAAAAACFJlc29sdmVkAAAAAAAAAAAAAAAIUmVmdW5kZWQ="]),
      options
    );
  }

   static deploy<T = Client>(args: { config: Config }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    get : this.txFromJson<Result<Remittance, Error>>,  fund : this.txFromJson<Result<null, Error>>,  open : this.txFromJson<Result<bigint, Error>>,  count : this.txFromJson<bigint>,  config : this.txFromJson<Config>,  resolve : this.txFromJson<Result<null, Error>>,  finalize : this.txFromJson<Result<null, Error>>,  mark_paid : this.txFromJson<Result<null, Error>>,  attach_escrow : this.txFromJson<Result<string, Error>>,  refund_unpaid : this.txFromJson<Result<null, Error>>,  attest_delivery : this.txFromJson<Result<null, Error>>,  refund_disputed : this.txFromJson<Result<null, Error>>,  finalize_unchallenged : this.txFromJson<Result<null, Error>>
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
   * Build a topics filter row for the "Paid" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  paidEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Paid", topicValues);
  }
  /**
   * Build a topics filter row for the "Funded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  fundedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Funded", topicValues);
  }
  /**
   * Build a topics filter row for the "Opened" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  openedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Opened", topicValues);
  }
  /**
   * Build a topics filter row for the "Disputed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  disputedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Disputed", topicValues);
  }
  /**
   * Build a topics filter row for the "Refunded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  refundedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Refunded", topicValues);
  }
  /**
   * Build a topics filter row for the "Resolved" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  resolvedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Resolved", topicValues);
  }
  /**
   * Build a topics filter row for the "Delivered" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  deliveredEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Delivered", topicValues);
  }
  /**
   * Build a topics filter row for the "Finalized" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  finalizedEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("Finalized", topicValues);
  }
  /**
   * Build a topics filter row for the "EscrowReady" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  escrowReadyEventFilter(topicValues?: { id?: bigint }): string[] {
    return this.spec.eventTopicFilter("EscrowReady", topicValues);
  }
}