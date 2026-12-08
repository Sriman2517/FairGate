"use client";

import { RetryingError } from "../components/retrying-error";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return <RetryingError retry={retry} title="We couldn't load this page."
    message="Something went wrong while loading this page. Please try again in a moment." />;
}
