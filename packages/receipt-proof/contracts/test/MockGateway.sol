// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// Test only: approves the calls it is told to, once each.
contract MockGateway {
    mapping(bytes32 => bool) private approved;

    function approve(bytes32 commandId, string calldata sourceChain, string calldata sourceAddress, address target, bytes32 payloadHash)
        external
    {
        approved[keccak256(abi.encode(commandId, sourceChain, sourceAddress, target, payloadHash))] = true;
    }

    function validateContractCall(bytes32 commandId, string calldata sourceChain, string calldata sourceAddress, bytes32 payloadHash)
        external
        returns (bool valid)
    {
        bytes32 key = keccak256(abi.encode(commandId, sourceChain, sourceAddress, msg.sender, payloadHash));
        valid = approved[key];
        approved[key] = false;
    }
}
