const core = require('@actions/core');
const github = require('@actions/github');
const { analyzeVelocity, analyzeActivity, analyzeAccount, botSignal } = require('./signals');
const { generateReport } = require('./report');

/**
 * Main entry point for the Open Slop GitHub Action
 */
async function run() {
    try {
        // Get inputs
        const token = core.getInput('github-token', { required: true });
        const octokit = github.getOctokit(token);
        const context = github.context;

        // Ensure this is a pull request event
        if (!context.payload.pull_request) {
            core.warning('This action only works on pull_request events');
            return;
        }

        const pr = context.payload.pull_request;
        const username = pr.user.login;

        // Skip bots entirely — dependabot, renovate, github-actions, etc. are not spam
        const isBot = pr.user.type === 'Bot' || username.endsWith('[bot]');
        if (isBot) {
            core.info(`Skipping Open Slop analysis: @${username} is a bot`);
            const report = generateReport({
                velocity: botSignal(),
                activity: botSignal(),
                account: botSignal(),
            });
            await octokit.rest.issues.createComment({
                owner: context.repo.owner,
                repo: context.repo.repo,
                issue_number: pr.number,
                body: report,
            });
            return;
        }

        core.info('Starting Open Slop analysis...');
        core.info(`PR #${pr.number} by @${username}`);

        // Run all three signal analyses
        core.info('Analyzing velocity signal...');
        const velocitySignal = await analyzeVelocity(octokit, context);

        core.info('Analyzing activity signal...');
        const activitySignal = await analyzeActivity(octokit, context);

        core.info('Analyzing account signal...');
        const accountSignal = await analyzeAccount(octokit, context);

        // Generate the report
        const report = generateReport({
            velocity: velocitySignal,
            activity: activitySignal,
            account: accountSignal,
        });

        core.info('Analysis complete. Posting comment...');

        // Post the comment
        await octokit.rest.issues.createComment({
            owner: context.repo.owner,
            repo: context.repo.repo,
            issue_number: pr.number,
            body: report,
        });

        core.info('Open Slop analysis posted successfully!');
    } catch (error) {
        core.setFailed(`Open Slop action failed: ${error.message}`);
    }
}

run();