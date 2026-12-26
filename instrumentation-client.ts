import { z } from "zod";

// Disable Zod v4 JIT Function("") probing in browsers so strict CSP without 'unsafe-eval'
// never logs ContentSecurityPolicyIssue (kEvalViolation) warnings.
z.config({ jitless: true });
