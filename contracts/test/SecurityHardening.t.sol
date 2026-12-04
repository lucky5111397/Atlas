// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../src/AgentVault.sol";
import "../src/MockPriceFeed.sol";

contract SecurityHardeningTest is Test {
    AgentVault public vault;
    MockPriceFeed public priceFeed;

    address public agent = address(0xA6E47);
    address public recipient = address(0xBEEF);
    address public attacker = address(0xBAD);

    receive() external payable {}

    function setUp() public {
        priceFeed = new MockPriceFeed(2500e8, 8);
        vault = new AgentVault{value: 5 ether}(
            agent,
            3 ether,
            1 ether,
            0.5 ether
        );
    }

    function test_ConstructorRevertsOnInvalidCaps() public {
        vm.expectRevert(AgentVault.InvalidCaps.selector);
        new AgentVault(agent, 1 ether, 2 ether, 0.5 ether);
    }

    function test_SetCapsRevertsOnInvalidCaps() public {
        vm.expectRevert(AgentVault.InvalidCaps.selector);
        vault.setCaps(1 ether, 2 ether, 0.5 ether);
    }

    function test_ExecuteTradeRevertsOnZeroAddress() public {
        vm.prank(agent);
        vm.expectRevert(AgentVault.ZeroAddress.selector);
        vault.executeTrade(0.1 ether, 2500e8, address(0), "");
    }

    function test_ExecuteTradeRevertsOnZeroAmount() public {
        vm.prank(agent);
        vm.expectRevert(AgentVault.ZeroAmount.selector);
        vault.executeTrade(0, 2500e8, recipient, "");
    }

    function test_ReceiveAndKillSwitchRevertAfterKill() public {
        vault.killSwitch();

        vm.expectRevert(AgentVault.VaultKilled.selector);
        (bool ok, ) = payable(address(vault)).call{value: 1 ether}("");
        ok;

        vm.expectRevert(AgentVault.VaultKilled.selector);
        vault.killSwitch();
    }

    function test_MockPriceFeedOnlyOwnerAndPositivePrice() public {
        vm.prank(attacker);
        vm.expectRevert(MockPriceFeed.OnlyOwner.selector);
        priceFeed.setPrice(3000e8);

        vm.expectRevert(MockPriceFeed.InvalidPrice.selector);
        priceFeed.setPrice(0);
    }
}
