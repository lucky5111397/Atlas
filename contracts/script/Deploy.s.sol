// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../src/AgentVault.sol";
import "../src/MockPriceFeed.sol";

contract DeployScript is Script {
    function run() external returns (MockPriceFeed priceFeed, AgentVault vault) {
        // Require explicit env vars instead of embedding private keys in source.
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address agentAddress = vm.envAddress("AGENT_ADDRESS");

        vm.startBroadcast(deployerPrivateKey);

        // 1. Deploy MockPriceFeed initialized to ETH @ $3,000 (8 decimals like Chainlink)
        priceFeed = new MockPriceFeed(3000 * 1e8, 8);

        // 2. Deploy AgentVault with 0.1 ETH escrow, 5 ETH max total cap, 1.5 ETH max per trade, 0.5 ETH approval threshold
        vault = new AgentVault{value: 0.1 ether}(
            agentAddress,
            5 ether,      // Max Total Spend
            1.5 ether,    // Max Per Trade Spend
            0.5 ether     // Approval Threshold
        );

        vm.stopBroadcast();

        console.log("MockPriceFeed deployed at:", address(priceFeed));
        console.log("AgentVault deployed at:", address(vault));
        console.log("Vault Owner:", vault.owner());
        console.log("Agent Address:", vault.agent());
        console.log("Escrow Balance:", address(vault).balance);
    }
}