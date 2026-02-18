const core = require('@actions/core');

/**
 * Analyzes the three signals for PR spam detection
 */

/**
 * Signal 1: Speed-Run Ratio (Velocity)
 * Calculates time between earliest commit and PR opened.
 * Always uses commit history — fork creation time is irrelevant and breaks for old forks.
 */
async function analyzeVelocity(octokit, context) {
    try {
        const { owner, repo } = context.repo;
        const prNumber = context.payload.pull_request.number;
        const prCreatedAt = new Date(context.payload.pull_request.created_at);

        // Always fetch commits for the PR to find the earliest one
        const commits = await octokit.rest.pulls.listCommits({
            owner,
            repo,
            pull_number: prNumber,
            per_page: 100,
        });

        if (commits.data.length === 0) {
            return {
                status: '⚪',
                label: 'Unknown',
                data: 'No commits found in PR',
                isRed: false,
                isYellow: false,
            };
        }

        // Find the earliest commit by author date
        const earliestCommit = commits.data.reduce((earliest, commit) => {
            const date = new Date(commit.commit.author.date);
            return date < new Date(earliest.commit.author.date) ? commit : earliest;
        });

        const startTime = new Date(earliestCommit.commit.author.date);
        const diffMinutes = (prCreatedAt - startTime) / (1000 * 60);

        if (diffMinutes < 10) {
            return {
                status: '🔴',
                label: 'Suspicious',
                data: `PR opened **${Math.round(diffMinutes)} mins** after first commit`,
                isRed: true,
                isYellow: false,
            };
        } else if (diffMinutes < 60) {
            return {
                status: '🟡',
                label: 'Fast',
                data: `PR opened **${Math.round(diffMinutes)} mins** after first commit`,
                isRed: false,
                isYellow: true,
            };
        } else {
            const hours = Math.round(diffMinutes / 60);
            return {
                status: '🟢',
                label: 'Normal',
                data: `PR opened **${hours} hour${hours !== 1 ? 's' : ''}** after first commit`,
                isRed: false,
                isYellow: false,
            };
        }
    } catch (error) {
        core.error(`Error analyzing velocity: ${error.message}`);
        return {
            status: '⚪',
            label: 'Error',
            data: 'Analysis failed',
            isRed: false,
            isYellow: false,
        };
    }
}

/**
 * Signal 2: Shotgun Factor (Recent Activity)
 * Counts recent PRs across all repos in last 24 hours
 */
async function analyzeActivity(octokit, context) {
    try {
        const username = context.payload.pull_request.user.login;
        const now = new Date();
        const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

        // Get user's recent public events
        const events = await octokit.rest.activity.listPublicEventsForUser({
            username,
            per_page: 100,
        });

        // Count PullRequestEvent in the last 24 hours
        const recentPRs = events.data.filter(event => {
            const eventDate = new Date(event.created_at);
            return event.type === 'PullRequestEvent' &&
                event.payload.action === 'opened' &&
                eventDate >= oneDayAgo;
        });

        const prCount = recentPRs.length;

        if (prCount > 10) {
            return {
                status: '🔴',
                label: 'High Volume',
                data: `User opened **${prCount} PRs** in other repos today`,
                isRed: true,
                isYellow: false,
            };
        } else if (prCount >= 3) {
            return {
                status: '🟡',
                label: 'Active',
                data: `User opened **${prCount} PRs** in last 24 hours`,
                isRed: false,
                isYellow: true,
            };
        } else {
            return {
                status: '🟢',
                label: 'Normal',
                data: `User opened **${prCount} PR${prCount !== 1 ? 's' : ''}** in last 24 hours`,
                isRed: false,
                isYellow: false,
            };
        }
    } catch (error) {
        core.error(`Error analyzing activity: ${error.message}`);
        return {
            status: '⚪',
            label: 'Error',
            data: 'Analysis failed',
            isRed: false,
            isYellow: false,
        };
    }
}

/**
 * Signal 3: Ghost Check (Account Weight)
 * Analyzes account age. Accounts > 1 year old are always Green.
 * Only new/very young accounts get flagged.
 */
async function analyzeAccount(octokit, context) {
    try {
        const username = context.payload.pull_request.user.login;
        const { owner, repo } = context.repo;

        // Get user information
        const userInfo = await octokit.rest.users.getByUsername({ username });

        const accountCreated = new Date(userInfo.data.created_at);
        const now = new Date();
        const accountAgeMonths = (now - accountCreated) / (1000 * 60 * 60 * 24 * 30);

        // Red: account less than 1 month old
        if (accountAgeMonths < 1) {
            return {
                status: '🔴',
                label: 'New Account',
                data: `Account created **${Math.round(accountAgeMonths * 30)} days** ago`,
                isRed: true,
                isYellow: false,
            };
        }

        // Green: account older than 1 year — senior devs making first OSS contributions shouldn't be flagged
        if (accountAgeMonths >= 12) {
            const years = Math.floor(accountAgeMonths / 12);

            // Check if they're an existing contributor (for the label)
            let label = 'Established';
            try {
                const commits = await octokit.rest.repos.listCommits({
                    owner,
                    repo,
                    author: username,
                    per_page: 1,
                });
                if (commits.data.length > 0) {
                    label = 'Trusted';
                }
            } catch (_) {
                // Not a contributor yet, that's fine
            }

            return {
                status: '🟢',
                label,
                data: `Account **${years} year${years !== 1 ? 's' : ''}** old`,
                isRed: false,
                isYellow: false,
            };
        }

        // Yellow: account between 1–12 months old
        const months = Math.floor(accountAgeMonths);
        return {
            status: '🟡',
            label: 'Young Account',
            data: `Account **${months} month${months !== 1 ? 's' : ''}** old`,
            isRed: false,
            isYellow: true,
        };
    } catch (error) {
        core.error(`Error analyzing account: ${error.message}`);
        return {
            status: '⚪',
            label: 'Error',
            data: 'Analysis failed',
            isRed: false,
            isYellow: false,
        };
    }
}

/**
 * Returns a neutral bot signal result
 */
function botSignal() {
    return {
        status: '🤖',
        label: 'Bot Account',
        data: 'Automated bot — skipped',
        isRed: false,
        isYellow: false,
    };
}

module.exports = {
    analyzeVelocity,
    analyzeActivity,
    analyzeAccount,
    botSignal,
};