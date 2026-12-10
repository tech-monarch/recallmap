/* eslint-disable */
import { forwardRef } from "react";
// Stand-in for next/link in the static preview only: a plain anchor.
const Link = forwardRef(function Link({ href, children, prefetch, ...rest }, ref) { return <a ref={ref} href={href} {...rest}>{children}</a>; });
export default Link;
