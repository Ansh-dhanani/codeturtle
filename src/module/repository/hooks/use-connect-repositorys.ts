'use client'

import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { connectRepository as connectRepositoryAction } from '../actions';
import { toast } from 'sonner';

type RepositoryRow = {
    id: number;
    isConnected: boolean;
    [key: string]: unknown;
};

type RepositoryPage = RepositoryRow[];

type ConnectVariables = {
    owner: string;
    repo: string;
    githubId: number;
};

import { authenticateWithGithub } from '@/utils/auth';
import { trackEvent, AnalyticsEvents } from '@/lib/analytics';

export const useConnectRepository = () => {
    const queryClient = useQueryClient();
    const router = useRouter();
    return useMutation({
        mutationFn: async ({ owner, repo, githubId }: ConnectVariables) => {
            const result = await connectRepositoryAction(owner, repo, githubId);
            if (result && 'error' in result) {
                const err = new Error(result.error as string) as Error & {
                    code?: string;
                    installUrl?: string;
                    onboardingPath?: string;
                };
                const extra = result as { code?: string; installUrl?: string; onboardingPath?: string };
                err.code = extra.code;
                err.installUrl = extra.installUrl;
                err.onboardingPath = extra.onboardingPath;
                throw err;
            }
            return result;
        },
        onMutate: async ({ githubId }: ConnectVariables) => {
            await queryClient.cancelQueries({ queryKey: ['repositories'] });

            const previousRepositories = queryClient.getQueryData<InfiniteData<RepositoryPage>>(['repositories']);

            queryClient.setQueryData<InfiniteData<RepositoryPage>>(['repositories'], (old) => {
                if (!old) return old;
                return {
                    ...old,
                    pages: old.pages.map((page) =>
                        page.map((repo) =>
                            repo.id === githubId
                                ? { ...repo, isConnected: true }
                                : repo,
                        ),
                    ),
                };
            });

            return { previousRepositories };
        },
        onSuccess: (_data, variables) => {
            toast.success("Repository connected successfully!");
            trackEvent(AnalyticsEvents.repositoryConnected, { repo: `${variables.owner}/${variables.repo}` });
            queryClient.invalidateQueries({ queryKey: ['repositories'] });
            queryClient.invalidateQueries({ queryKey: ['connected-repositories'] });
        },
        onError: (error: unknown, _variables, context) => {
            if (context?.previousRepositories) {
                queryClient.setQueryData(['repositories'], context.previousRepositories);
            }
            const message = error && typeof error === 'object' && 'message' in error
                ? (error as { message: string }).message
                : "An error occurred while connecting the repository.";

            const coded = error as { code?: string; onboardingPath?: string; installUrl?: string };

            // Incomplete setup is not an error: route into the guided
            // onboarding flow (install app → connect repo) and come back.
            if (coded?.code === "APP_NOT_INSTALLED") {
                toast.info("One quick GitHub step first — finishing setup…");
                router.push(coded.onboardingPath ?? "/onboarding");
                return;
            }

            const lower = message.toLowerCase();

            // Genuine auth expiry: re-authorizing refreshes the token.
            if (
                lower.includes("bad credentials") ||
                lower.includes("authentication expired") ||
                lower.includes("invalid or expired github token") ||
                lower.includes("reconnect your github account")
            ) {
                toast.error("Auth expired or insufficient scopes. Redirecting to GitHub to re-authorize...");
                authenticateWithGithub().catch(console.error);
                return;
            }

            // Fallback for any not-installed error that arrives without the
            // structured code: same redirect, still no error toast.
            if (
                lower.includes("not installed") ||
                lower.includes("resource not accessible by integration")
            ) {
                toast.info("One quick GitHub step first — finishing setup…");
                router.push("/onboarding");
                return;
            }

            toast.error("Error connecting repository: " + message);
            console.error(error);
        },
    });
}
