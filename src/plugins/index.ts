// SPDX-License-Identifier: GPL-3.0-or-later

import type { Solder } from "../core/solder.ts";
import type { Plugin } from "../core/types.ts";
import { keywordAlert, muteNewServers, voiceNarrator } from "./alerts.ts";
import { anonymiseFileNames, noReplyPing, sendTimestamps, silentSend, textReplace, unindent } from "./chat.ts";
import { messageClickActions, noMiddleClickPaste, revealAllSpoilers } from "./interaction.ts";
import { blurMedia, coloredNames, friendsOnline, noTypingAnimation } from "./looks.ts";
import { hideAttachments, jumpToTop, serverInfo, viewRaw } from "./menus.ts";
import { animatedRoleIcons } from "./animatedRoleIcons.ts";
import { betterFolders } from "./betterFolders.ts";
import { callTimer } from "./callTimer.ts";
import { gameActivity } from "./gameActivity.ts";
import { gameActivityToggle } from "./gameActivityToggle.ts";
import { idleFix } from "./idleFix.ts";
import { messageLogger } from "./messageLogger.ts";
import { relationshipNotifier } from "./relationshipNotifier.ts";
import { resizeMemberList } from "./resizeMemberList.ts";
import { serverCopy } from "./serverCopy.ts";
import { settingsPage } from "./settingsPage.ts";
import { showUsernames } from "./showUsernames.ts";
import { silentTyping } from "./silentTyping.ts";
import { solderedTitle } from "./solderedTitle.ts";
import { stopStreaming } from "./stopStreaming.ts";
import { createUpdates, updater } from "./updater.ts";

export function createPlugins(getSolder: () => Solder): Plugin[] {
    const updates = createUpdates(getSolder);
    return [
        settingsPage(getSolder, updates),
        updater(getSolder, updates),
        callTimer(getSolder),
        stopStreaming(getSolder),
        showUsernames(getSolder),
        relationshipNotifier(getSolder),
        idleFix(getSolder),
        silentTyping(),
        messageLogger(getSolder),
        betterFolders(getSolder),
        resizeMemberList(getSolder),
        textReplace(getSolder),
        unindent(getSolder),
        sendTimestamps(getSolder),
        silentSend(getSolder),
        noReplyPing(getSolder),
        anonymiseFileNames(getSolder),
        viewRaw(getSolder),
        hideAttachments(getSolder),
        jumpToTop(getSolder),
        serverInfo(getSolder),
        serverCopy(getSolder),
        revealAllSpoilers(),
        messageClickActions(getSolder),
        noMiddleClickPaste(),
        noTypingAnimation(),
        blurMedia(getSolder),
        coloredNames(getSolder),
        friendsOnline(getSolder),
        keywordAlert(getSolder),
        voiceNarrator(getSolder),
        muteNewServers(getSolder),
        gameActivity(getSolder),
        gameActivityToggle(getSolder),
        animatedRoleIcons(getSolder),
        solderedTitle(),
    ];
}
