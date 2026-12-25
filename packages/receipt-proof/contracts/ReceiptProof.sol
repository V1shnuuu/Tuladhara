// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {AxelarExecutable} from "@axelar-network/axelar-gmp-sdk-solidity/contracts/executable/AxelarExecutable.sol";

/// @notice Copies of Tuladhara receipts, proven by Axelar to come from the one Stellar contract that
/// reads them from the receipts contract. No owner and no upgrade: a stored receipt cannot change.
contract ReceiptProof is AxelarExecutable {
    uint256 private constant VERSION = 1;
    /// The version word plus one word per field of `Receipt`.
    uint256 private constant PAYLOAD_LENGTH = 13 * 32;
    uint8 private constant MAX_BASIS = 2;

    /// Field order is the wire order after the version word.
    struct Receipt {
        uint64 id;
        int128 usdcAmount; // stroops, 7 decimals
        int128 marketLocalMinor;
        int128 quotedLocalMinor;
        int128 paidLocalMinor;
        int128 deliveredLocalMinor;
        int128 spreadOpenBps;
        int128 spreadPaidBps;
        uint8 basis; // 0 recipient, 1 optimistic, 2 arbiter
        uint64 finalizedAt;
        bytes32 currency;
        bytes32 payoutOrderId; // first 32 bytes of the Stellar order id
    }

    /// What the order id says stands behind the payout (packages/sdk/src/payout.ts). No value means
    /// "measured": no payout partner is connected.
    enum PayoutKind {
        Simulated,
        Fystack, // only 32 bytes arrive, so the Stellar transaction hash cannot be checked here
        Unverified
    }

    // Ordered to fill six slots, which keeps the gas of one proof low.
    struct Stored {
        int128 usdcAmount;
        int128 marketLocalMinor;
        int128 quotedLocalMinor;
        int128 paidLocalMinor;
        int128 deliveredLocalMinor;
        int128 spreadOpenBps;
        int128 spreadPaidBps;
        uint64 finalizedAt;
        uint8 basis;
        bool exists;
        bytes32 currency;
        bytes32 payoutOrderId;
    }

    bytes32 public immutable sourceChainHash;
    bytes32 public immutable sourceAddressHash;

    mapping(uint64 => Stored) private receipts;

    event ReceiptProved(uint64 indexed id, bytes32 indexed currency, bytes32 payoutOrderId, bytes32 commandId);

    error WrongSource();
    error WrongLength(uint256 length);
    error WrongVersion(uint256 version);
    error WrongBasis(uint8 basis);
    error ConflictingReceipt(uint64 id);
    error UnknownReceipt(uint64 id);

    constructor(address gateway_, string memory sourceChain_, string memory sourceAddress_) AxelarExecutable(gateway_) {
        sourceChainHash = keccak256(bytes(sourceChain_));
        sourceAddressHash = keccak256(bytes(sourceAddress_));
    }

    /// `simulated` is true unless a payout partner measured the payout. None is connected, so it is
    /// true for every receipt, as `isSimulatedOrder` is.
    function getReceipt(uint64 id) external view returns (Receipt memory receipt, bool simulated, PayoutKind kind) {
        if (!receipts[id].exists) revert UnknownReceipt(id);
        receipt = _load(id);
        return (receipt, true, _payoutKind(receipt.payoutOrderId));
    }

    /// Runs only after `AxelarExecutable.execute` had the gateway validate the call.
    function _execute(
        bytes32 commandId,
        string calldata sourceChain,
        string calldata sourceAddress,
        bytes calldata payload
    ) internal override {
        if (keccak256(bytes(sourceChain)) != sourceChainHash || keccak256(bytes(sourceAddress)) != sourceAddressHash) {
            revert WrongSource();
        }
        Receipt memory receipt = _decode(payload);
        if (receipts[receipt.id].exists) {
            // Anyone may send the same receipt again from Stellar.
            if (keccak256(abi.encode(VERSION, _load(receipt.id))) != keccak256(payload)) {
                revert ConflictingReceipt(receipt.id);
            }
            return;
        }
        _store(receipt);
        emit ReceiptProved(receipt.id, receipt.currency, receipt.payoutOrderId, commandId);
    }

    function _decode(bytes calldata payload) private pure returns (Receipt memory receipt) {
        if (payload.length != PAYLOAD_LENGTH) revert WrongLength(payload.length);
        uint256 version = uint256(bytes32(payload[:32]));
        if (version != VERSION) revert WrongVersion(version);
        (, receipt) = abi.decode(payload, (uint256, Receipt));
        if (receipt.basis > MAX_BASIS) revert WrongBasis(receipt.basis);
    }

    function _store(Receipt memory receipt) private {
        Stored storage s = receipts[receipt.id];
        s.usdcAmount = receipt.usdcAmount;
        s.marketLocalMinor = receipt.marketLocalMinor;
        s.quotedLocalMinor = receipt.quotedLocalMinor;
        s.paidLocalMinor = receipt.paidLocalMinor;
        s.deliveredLocalMinor = receipt.deliveredLocalMinor;
        s.spreadOpenBps = receipt.spreadOpenBps;
        s.spreadPaidBps = receipt.spreadPaidBps;
        s.finalizedAt = receipt.finalizedAt;
        s.basis = receipt.basis;
        s.exists = true;
        s.currency = receipt.currency;
        s.payoutOrderId = receipt.payoutOrderId;
    }

    function _load(uint64 id) private view returns (Receipt memory receipt) {
        Stored storage s = receipts[id];
        receipt.id = id;
        receipt.usdcAmount = s.usdcAmount;
        receipt.marketLocalMinor = s.marketLocalMinor;
        receipt.quotedLocalMinor = s.quotedLocalMinor;
        receipt.paidLocalMinor = s.paidLocalMinor;
        receipt.deliveredLocalMinor = s.deliveredLocalMinor;
        receipt.spreadOpenBps = s.spreadOpenBps;
        receipt.spreadPaidBps = s.spreadPaidBps;
        receipt.basis = s.basis;
        receipt.finalizedAt = s.finalizedAt;
        receipt.currency = s.currency;
        receipt.payoutOrderId = s.payoutOrderId;
    }

    function _payoutKind(bytes32 orderId) private pure returns (PayoutKind) {
        if (orderId == bytes32(0)) return PayoutKind.Simulated;
        if (_startsWith(orderId, "fystack-")) {
            return _isHexFrom(orderId, 8) ? PayoutKind.Fystack : PayoutKind.Unverified;
        }
        if (_startsWith(orderId, "preview-") || _startsWith(orderId, "e2e-order-") || _startsWith(orderId, "arb-")) {
            return PayoutKind.Simulated;
        }
        return PayoutKind.Unverified;
    }

    function _startsWith(bytes32 value, bytes memory prefix) private pure returns (bool) {
        for (uint256 i = 0; i < prefix.length; i++) {
            if (value[i] != prefix[i]) return false;
        }
        return true;
    }

    function _isHexFrom(bytes32 value, uint256 start) private pure returns (bool) {
        for (uint256 i = start; i < 32; i++) {
            bytes1 c = value[i];
            bool digit = c >= "0" && c <= "9";
            bool letter = (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
            if (!digit && !letter) return false;
        }
        return true;
    }
}
