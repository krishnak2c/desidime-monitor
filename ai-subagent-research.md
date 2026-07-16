# AI Through Sub-Agents: Research Summary (2025-2026)

> Compiled: 2026-07-06 | Sources: 30+ articles, docs, papers, and repos

---

## 1. Sub-Agent Architecture: Core Concept

A **sub-agent** is an isolated AI instance spawned by a parent (orchestrator) agent, with:
- **Its own context window** — no visibility into parent conversation history
- **Scoped tool access** — least-privilege per sub-task
- **Independent model assignment** — cheap models for simple tasks, frontier for complex
- **Single-shot return** — only the final summary reaches the parent; all exploration noise is discarded

The core insight: **delegate work the parent doesn't need to remember** to an isolated context, and receive back only a clean summary. This prevents context window pollution and enables parallel work.

> **Key decision rule**: If the parent does not need to know *how* a task was executed, it is a sub-agent candidate. [source: subagent-architecture-deep-dev-community]

---

## 2. Coordination Patterns

### 2.1 Four Primary Patterns

| Pattern | Description | Best For | Complexity | Reliability |
|---------|-------------|----------|------------|-------------|
| **Orchestrator-Worker** (Conductor) | Central brain decomposes task, delegates to workers, synthesizes results | General-purpose enterprise, well-defined multi-step workflows | Medium | High |
| **Pipeline** (Assembly Line) | Sequential stages — output of one agent feeds next | Data processing, claims, audit-trail workflows | Low | High |
| **Hierarchical** (Manager-Worker Tree) | Orchestrator → mid-level managers → their own worker pools | 10+ agents, complex org, enterprise scale | High | Medium |
| **Peer-to-Peer** (Debate/Consensus) | Agents communicate directly, no central coordinator | Creative tasks, brainstorming, quality-through-diversity | High | Variable |

[Sources: raftlabs-mas-guide, inventiple-mas, alicelabs-orchestration]

### 2.2 Philipp Schmid's Four Sub-Agent Patterns (2026)

Philipp Schmid's practical escalation ladder [source: philschmid-subagent-patterns-2026]:

| Pattern | Mechanism | Model Requirement | Result Collection |
|---------|-----------|-------------------|-------------------|
| **1. Tool/function call** | Sub-agent as an inline tool call | Any model with tool-use | Inline as tool response |
| **2. Spawn-and-wait** | Fire-and-forget spawn, collect via `wait_agent` | Model must reason about *when* to wait | Batched via `wait_agent` |
| **3. Message-based persistent agents** | Long-lived agents with message passing, follow-up instructions | Model must track multi-agent state across turns | Incremental delivery |
| **4. Agent-as-platform** | Full agent manages pools of persistent workers, P2P messaging | Frontier models for every agent | Only what agents explicitly report |

**Guidance**: Start with Pattern 1. Most "multi-agent" needs work with a well-prompted inline tool call. Move up only when genuinely needed.

### 2.3 Topology Variants (from research)

- **Centralized orchestrator + sub-agents** — Kimi Agent Swarm, M-GRPO, Puppeteer
- **Graph-of-Agents (GoA)** — Graph-structured message passing between agents with node sampling and directed message passing [arxiv 2604.17148]
- **Supervisor-worker** — LangGraph supervisor pattern, Google ADK transfer calls
- **Swarm/group-chat** — AutoGen group chat, agents hand off to each other
- **Recursive decomposition** — ROMA framework: Atomizer → Planner → Executor → Aggregator [arxiv 2602.01848]
- **Company-style hierarchy** — OrgAgent: Governance → Execution → Compliance layers [arxiv 2604.01020]
- **Agentic Neural Network** — Layer-by-layer cooperative teams, forward + backward optimization [ACL 2026 findings]

---

## 3. Tool-Specific Implementations

### 3.1 Claude Code (Anthropic)

| Feature | Detail |
|---------|--------|
| **Agent definition** | Markdown files with YAML frontmatter in `.claude/agents/` |
| **Delegation** | Automatic (via `description` field matching) or explicit (`@agent-name`) |
| **Context model** | Fresh isolated window per sub-agent; `fork` variant inherits parent history |
| **Tool isolation** | Per-agent tool allowlist; sub-agents never get the `Agent` tool (no recursion) |
| **Parallelism** | 3-5 concurrent sub-agents recommended sweet spot |
| **Dynamic Workflows** (2026) | Lead plans and fans out tens/hundreds of parallel sub-agents |
| **Performance Outcomes** | Grader evaluates each sub-agent result against a rubric; failures sent back to revise |
| **SubagentStop hook** | Gates sub-agent output; can inject additional context at hook time |
| **Session-wide agent** | `--agent <name>` flag runs entire session as that agent |
| **Background tasks** | Auto-backgrounds long-running agents |

**Key stat**: Anthropic's multi-agent research system (Opus 4 orchestrator + Sonnet 4 workers) outperformed single-agent Opus 4 by **90.2%** on internal research evaluation. [source: particula-deep-agents-pattern]

**Scaling example**: 16 parallel Claude agents jointly built a C compiler across ~2,000 sessions and ~100,000 lines of Rust — largest public multi-agent code-gen case study. [source: RL-MAS-orchestration-traces]

### 3.2 Codex CLI (OpenAI)

| Feature | Detail |
|---------|--------|
| **Agent definition** | TOML files in `~/.codex/agents/` or `.codex/agents/` (project) |
| **Model per agent** | Configurable: `gpt-5.5` (demanding), `gpt-5.4` (balanced), `gpt-5.4-mini` (cheap/fast) |
| **Sandbox modes** | `read-only`, `workspace-write`, `danger-full-access` per agent |
| **Orchestration tools** | `spawn_agent`, `wait_agent`, `send_message`, `close_agent`, `followup_task`, `resume_agent`, `list_agents` |
| **API versions** | `multi_agents` (v1) and `multi_agents_v2` (with `SpawnAgentToolOptions`) |
| **CSV batch** | `spawn_agents_on_csv` — one worker per CSV row, waits for full batch |
| **Depth control** | `max_depth` defaults to 1 (prevents recursive nesting) |
| **Thread cap** | `max_threads` defaults to 6 concurrent agents |
| **Timeout** | `job_max_runtime_seconds` — defaults to 1800s per worker |

**Sub-agent workflow example**: "Spawn one subagent for security risks, one for test gaps, and one for maintainability. Wait for all three, then summarize the findings by category with file references." [source: openai-codex-subagents]

### 3.3 OpenCode (opencode.ai)

| Feature | Detail |
|---------|--------|
| **Delegation surface** | `build` / `plan` modes plus `@general` helper |
| **ACP-based** | Agent Client Protocol for session init, prompt submission, permissions, forking |
| **Permission model** | Child work inherits same allow/deny/ask model as parent |
| **Subagent-to-subagent** | Configurable via `task_budget` per agent (default: disabled) |
| **Depth control** | `level_limit` prevents runaway nesting |
| **Session persistence** | Sub-agent sessions can be resumed across multiple task calls |
| **Session trees** | Hierarchical TUI with ` s` dialog for nested session navigation |
| **Background agents** | oh-my-opencode v2.14+ async agent delegation |

**Key implementation detail**: Permission requests from child sessions are forwarded through ACP; PRs have added recursive permission bubbling for sub-sub-agents. [source: opencode-github-issues/PRs]

### 3.4 Cross-Agent Delegation

**Chorus** (valpere/chorus) — Full delegation mesh across 6 agents:

| From \ To | Claude | OpenCode | Gemini | Codex | Cursor | Kilo |
|-----------|--------|----------|--------|-------|--------|------|
| Any agent | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

Workflow patterns: `council(task)` — all 5 agents in parallel; `parallel_review()` — parallel git diff review; `parallel_debug()` — parallel root-cause; `vote()` — YES/NO/ABSTAIN tally.

**ultracode-external-agents** (payne0420) — Claude Code skills that delegate to Codex, Cursor, opencode, or raw HTTP endpoints, with workflow orchestration.

**formiat/multi-agent-orchestration** — Codex as orchestrator delegates bounded work to local Claude or OpenCode via inbox/outbox file protocol. Codex owns review gate.

---

## 4. Best Practices (Consensus Across Sources)

### 4.1 When to Use Sub-Agents

- Task is **bounded and self-contained** — no mid-execution parent feedback needed
- Task is **genuinely independent** from other parallel work — no implicit dependencies
- Tool set is a **strict subset** of parent's tool set
- Parent should **not need to know execution details** — context isolation is valuable
- Task benefits from a **fresh context window** — no history pollution

### 4.2 When NOT to Use Sub-Agents

- Task requires **iterative back-and-forth** with parent mid-execution
- Task has **implicit dependencies** on other concurrent sub-agents' findings
- Overhead of spawning exceeds benefit — sub-agents consume additional LLM calls
- Task is **trivial** — a well-prompted inline tool call suffices

### 4.3 Structural Rules

| Rule | Rationale |
|------|-----------|
| **Prevent recursive spawning** | Don't pass `spawn_agent`/`Agent` tool to sub-agents; enforce structurally |
| **Guard ReAct loops** | Add `maxTurns`/`max_iterations` limit to prevent runaway tool calling |
| **Use structured return types** | Sub-agent output must separate success from error; parent handles failure explicitly |
| **Set aggressive timeouts** | 2-5 minutes for bounded tasks; orchestrator must have recovery path |
| **Clean Summary Discipline** | Every sub-agent definition must specify output contract: sections, max length, what to omit |
| **Least-privilege tools** | Sub-agents only get tools relevant to their task — limits blast radius |
| **3-5 concurrent max** | Beyond that, merging summaries costs more than parallelism saves |
| **Route cheap work to cheap models** | Exploratory sub-agents can run on Haiku-class models at 10x cost savings |

### 4.4 The Clean Summary Discipline

Every sub-agent must specify:
- What sections the summary contains
- Maximum length
- What must be omitted (raw file dumps, full stack traces, verbatim logs)

This is as important as the input contract. [source: ranjan-subagents-parallelism]

### 4.5 Composability Patterns

**Skills + Hooks + Sub-Agents** (Claude Code ecosystem):
- **Skill** teaches *how* to do something
- **Hook** enforces a *rule* (e.g., never push to main)
- **Sub-agent** *isolates* the work

Use all three together for production-grade agent setups. [source: totalum-claude-code-subagents]

---

## 5. Research Landscape (2025-2026)

### 5.1 Key Papers

| Paper | Date | Contribution |
|-------|------|-------------|
| **Multi-Agent Collaboration: A Survey of LLMs** (Tran et al.) | Jan 2025 | Extensive survey + extensible framework; 650+ citations |
| **LLMs Working in Harmony** (arXiv 2504.01963) | Mar 2025 | Mixture-of-Agents + ReAct as most effective strategies |
| **From Static Templates to Dynamic Runtime Graphs** (Yue et al.) | Mar 2026 | Workflow optimization as first-class design target |
| **Graph-of-Agents (GoA)** (arXiv 2604.17148) | Apr 2026 | Graph-based multi-agent LLM communication; 3 selected agents beat 6-agent baselines |
| **DiffMAS** (arXiv 2604.21794) | Apr 2026 | KV-mediated latent communication as trainable interface between agents |
| **ROMA** (arXiv 2602.01848) | Feb 2026 | Recursive Open Meta-Agents for long-horizon tasks; 9.9% accuracy gain over Kimi-Researcher |
| **REDEREF** | 2026 | Thompson-sampling delegation + calibrated self-reflection; 10-30% fewer tokens |
| **MetaGen** (arXiv 2601.19290) | Jan 2026 | Self-evolving roles and topologies at inference time |
| **OrgAgent** (arXiv 2604.01020) | Apr 2026 | Company-style hierarchical MAS: Governance → Execution → Compliance |
| **Self-Evolving MAS via Textual Backpropagation** | ACL 2026 | Agentic Neural Network: forward/backward agent-team optimization |
| **Beyond Self-Talk: Communication-Centric Survey** | May 2026 | Communication-centric framework for LLM-MAS |
| **Multi-Agent Orchestration Survey** (preprints.org) | Mar 2026 | 4-framework comparison (LangGraph/CrewAI/AutoGen/OpenAI SDKs) + protocol stack |
| **RL for LLM-MAS through Orchestration Traces** (arXiv 2605.02801) | May 2026 | Orchestration traces as common unit for auditing reward design + credit assignment |

### 5.2 Framework Landscape

| Framework | Philosophy | Best Topology |
|-----------|-----------|---------------|
| **LangGraph** | Deterministic control via explicit graph specification | Supervisor-worker, pipeline, stateful DAG |
| **CrewAI** | High-level role/task abstraction | Role-based teams, peer collaboration |
| **AutoGen** | Group-chat, agent-to-agent handoff | Swarm, P2P, hierarchical |
| **OpenAI Agents SDK** | Native handoff, built-in guardrails, tracing | Handoff chains, fast deployment |
| **Google ADK** | Transfer calls as first-class primitive | Hierarchical, transfer-based |
| **MetaGPT** | SOP-driven, structured multi-role | Hierarchical (product owner → architect → engineer → etc.) |

**Key stat**: 76% of 17 surveyed frameworks adopt **modular/extensible architectures**. 88% are open-source/code-first. [source: scitepress-MAS-platforms-review]

**Protocol convergence**: MCP (agent-to-tool) and A2A (agent-to-agent) occupy complementary layers. ACP-A2A merger signals protocol consolidation. ANP provides decentralized discovery. [source: preprints-MAS-orchestration-survey]

### 5.3 Industry Convergence

> "The 2025 debate over multi-agent AI is over. Anthropic, Cognition, and OpenAI all converged on orchestrator + isolated subagents." — FlowHunt, Apr 2026 [source: flowhunt-mas-2026]

**Enterprise adoption**: Multi-agent architectures surged in 2025 and became the default pattern for production AI workloads in 2026. [source: inventiple-mas-guide]

**Production reality**: Only 1 in 12 companies (2026 arXiv study) operates at Level 3 (Multi-Agent Orchestration); most remain at Level 1-2. [source: alicelabs-orchestration]

---

## 6. Failure Modes to Know

| Failure Mode | Mitigation |
|-------------|------------|
| **Orchestrator single point of failure** | Circuit breakers, fallback agents, timeout recovery |
| **Silent sub-agent failures** | Structured return types (success vs error) |
| **Context pollution via shared state** | Isolated context windows per sub-agent |
| **Infinite delegation loops** | `max_depth` / `task_budget` / level limits |
| **Compounding inference costs** | Route cheap work to cheap models; model 2-5x cost before scaling |
| **Cascading permission hangs** | Recursive permission bubbling through agent hierarchy |
| **Orchestrator as bottleneck** | Dynamic delegation, peer-to-peer for latency-sensitive paths |
| **Coordination logic hard to test** | Explicit handoff contracts with typed schemas |

---

## 7. Recommendation Flowchart

```
Task at hand?
├─ ≤15 steps, tightly coupled, single domain?
│   └─ Single agent with well-prompted tools (Pattern 1)
├─ Independent sub-tasks that could run in parallel?
│   └─ Orchestrator + spawn-and-wait workers (Pattern 2)
├─ Multi-step workflow with specialists?
│   └─ Hierarchical supervisor-worker with persistent agents (Pattern 3)
├─ Creative/exploratory, benefits from diverse perspectives?
│   └─ Peer-to-peer debate/council (Pattern 4)
└─ Enterprise scale, 10+ agent types, complex org?
    └─ Hierarchical multi-tier (Pattern 3+)
```

**Start lean. Add agents only when measured evidence shows they're needed.**

---

## 8. References

### Documentation
- [Claude Code Sub-agents](https://code.claude.com/docs/en/sub-agents) — official Anthropic docs
- [Codex CLI Sub-agents](https://developers.openai.com/codex/concepts/subagents) — official OpenAI docs
- [OpenCode Agents](https://opencode.ai/docs/agents/) — official OpenCode docs
- [OpenCode ACP](https://opencode.ai/docs/acp/) — Agent Client Protocol implementation

### Key Articles
- [Claude Code Subagents: The 2026 Production Playbook](https://www.totalum.app/blog/claude-code-subagents-totalum) — Totalum Blog, Jun 2026
- [How Agents Manage Other Agents: Four Subagent Patterns](https://www.philschmid.de/subagent-patterns-2026) — Philipp Schmid, May 2026
- [Sub-Agent Architectures: Patterns, Trade-offs, and Implementation](https://dev.to/zoricic/sub-agent-architectures-patterns-trade-offs-and-a-kotlin-implementation-13dh) — DEV, Mar 2026
- [Deep Agents Pattern: Planner, Files, Subagents](https://particula.tech/blog/deep-agents-pattern-planner-filesystem-subagents-architecture) — Particula Tech, Jun 2026
- [Subagents: Parallelism Inside a Single Agent Session](https://ranjankumar.in/subagents-parallelism-inside-session) — Ranjan Kumar, Apr 2026
- [Custom Coding Subagents Guide](https://niteagent.com/blog/custom-coding-subagents-guide-2026/) — NiteAgent, Jun 2026
- [SubAgent Architecture Deep Dive](https://dev.to/wonderlab/subagent-architecture-deep-dive-how-ai-systems-achieve-specialization-through-delegation-5apf) — DEV, Apr 2026
- [Multi-Agent Systems: Architecture Patterns Guide](https://www.raftlabs.com/blog/multi-agent-systems-guide) — RaftLabs, Nov 2025
- [Multi-Agent AI Architecture Guide](https://www.inventiple.com/blog/multi-agent-ai-systems-architecture-guide) — Inventiple, Jun 2026
- [Multi-Agent System Orchestration](https://atlan.com/know/multi-agent-system-orchestration/) — Atlan, Apr 2026
- [AI Agent Orchestration: Coordinating Complex Pipelines](https://alicelabs.ai/en/insights/ai-agent-orchestration) — Alice Labs
- [Multi-Agent AI Systems in 2026: What Research Says](https://www.flowhunt.io/blog/multi-agent-ai-system/) — FlowHunt, Apr 2026

### GitHub Repos
- [xuio/claude-code-codex-subagents](https://github.com/xuio/claude-code-codex-subagents) — Codex sub-agents for Claude Code (MCP)
- [payne0420/claude-ultracode-agents](https://github.com/payne0420/claude-ultracode-agents) — External agent delegation skills
- [essov3/delegate-skills](https://github.com/essov3/delegate-skills) — codex-delegate + opencode-delegate skills
- [formiat/multi-agent-orchestration](https://github.com/formiat/multi-agent-orchestration) — Codex orchestrates Claude/OpenCode
- [valpere/chorus](https://github.com/valpere/chorus) — 6-agent cross-delegation mesh

### Academic Papers
- Tran et al., "Multi-Agent Collaboration Mechanisms: A Survey of LLMs" — arXiv 2501.06322, Jan 2025
- "Graph-of-Agents: A Graph-based Framework for Multi-Agent LLM Collaboration" — arXiv 2604.17148
- "DiffMAS: End-to-End Optimization of Multi-Agent Language Systems" — arXiv 2604.21794
- "ROMA: Recursive Open Meta-Agent Framework" — arXiv 2602.01848
- "MetaGen: Self-Evolving Roles and Topologies" — arXiv 2601.19290
- "OrgAgent: Organize Your Multi-Agent System like a Company" — arXiv 2604.01020
- "Self-Evolving Multi-Agent Systems via Textual Backpropagation" — ACL 2026 Findings
- "Beyond Self-Talk: Communication-Centric Survey of LLM-MAS" — Frontiers of Computer Science, May 2026
- "RL for LLM-based MAS through Orchestration Traces" — arXiv 2605.02801, May 2026
- "From Static Templates to Dynamic Runtime Graphs" — arXiv 2603.22386, Mar 2026
