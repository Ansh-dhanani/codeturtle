/**
 * Theme-aware CodeTurtle wordmark. Decorative - nearby links/headings carry the accessible name.
 * width/height attrs match the rendered size (h-5/6 display) so the logo
 * reserves the right box before CSS loads — with intrinsic 800px attrs it
 * flashes huge on slow first paint.
 */
export function BrandMark({ className = "h-7 w-auto" }: { className?: string }) {
	return (
		<>
			<img
				src="/codeturtle-logo-light.svg"
				alt=""
				aria-hidden="true"
				width={68}
				height={40}
				className={`${className} block dark:hidden`}
			/>
			<img
				src="/codeturtle-logo-dark.svg"
				alt=""
				aria-hidden="true"
				width={68}
				height={40}
				className={`${className} hidden dark:block`}
			/>
		</>
	);
}
