# Codebase Visualizer

An AI-powered web app that analyzes a local codebase directory and generates Mermaid.js diagrams using an agentic LLM workflow.

---

## Resources

### Diagram
Represents a saved diagram generated from a codebase.

| Attribute | Type | Description |
|---|---|---|
| `_id` | ObjectId | Auto-generated MongoDB ID |
| `directory` | String | Absolute path to the analyzed directory |
| `diagramType` | String | Type of diagram (e.g. "Component Diagram") |
| `diagramCode` | String | Raw Mermaid.js diagram code |

---

## REST API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/diagrams` | Retrieve all saved diagrams |
| `POST` | `/diagrams` | Save a new diagram |
| `DELETE` | `/diagrams/:id` | Delete a diagram by ID |
| `POST` | `/generate` | Run the agentic workflow to generate a diagram from a directory |
| `POST` | `/fix` | Re-invoke the LLM to fix invalid Mermaid.js code |

---

## Data Model

### Diagram Schema (Mongoose)

```js
{
  directory:   String,   // path to the scanned project
  diagramType: String,   // diagram type label chosen by the user
  diagramCode: String,   // raw Mermaid.js output
}
```

### Agent Graph State

```js
{
  directory:      String,    // input directory path
  diagramType:    String,    // requested diagram type
  messages:       Array,     // LLM message history (appended)
  fileStructure:  Array,     // list of { label, type } entries
  fileContents:   Array,     // list of { filename, content } (appended)
  filesRead:      Number,    // count of files read so far
  toolCalls:      Array,     // pending tool calls from LLM response
  diagramCode:    String,    // generated Mermaid.js code
  validationError:String,    // error from last validation attempt
}
```

---

## Agentic Workflow

The agent uses a **LangGraph StateGraph** with a local LLM (via Ollama) to read project files and produce a Mermaid diagram. The LLM uses tool-calling to selectively read files before generating output.

### Agent Graph

```
START
  │
  ▼
fileLayoutExtractor ──── (has tool calls & filesRead < 3) ──→ readFile ─┐
  │                                                                       │
  └──── (no tool calls or filesRead ≥ 3) ──→ translateDiagram ◄──────────┘
                                                    │
                                                    ▼
                                              validateCode
                                                    │
                                   ┌────────────────┴────────────────┐
                             (error) │                           (valid) │
                                    ▼                                  ▼
                            translateDiagram                          END
```

### Nodes

| Node | Description |
|---|---|
| `fileLayoutExtractor` | Lists the directory contents and asks the LLM which file to read next via `read_file` tool |
| `readFile` | Executes the `read_file` tool call and stores the file content in state |
| `translateDiagram` | Prompts the LLM to generate Mermaid.js code from all read file contents |
| `validateCode` | Checks that the output starts with a valid Mermaid keyword and contains no markdown fences |

### Tool

**`read_file`** — reads a single file from the project directory given `dir` and `file` arguments.

---

## Tech Stack

- **Frontend:** Vue 3 (CDN), Mermaid.js
- **Backend:** Node.js, Express
- **Database:** MongoDB Atlas (Mongoose)
- **AI:** LangChain + LangGraph, Ollama (local LLM)
