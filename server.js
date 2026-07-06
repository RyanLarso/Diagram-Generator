const express = require('express');
const cors = require('cors');
const fs = require('fs');
const mongoose = require('mongoose');

mongoose.connect('mongodb+srv://se4200:Rx7FssJUdqaHQmHH@cluster0.f2zmloy.mongodb.net/?appName=Cluster0', {
    dbName: "CodeVisualizer"
});

const diagramSchema = new mongoose.Schema({
    directory: { type: String },
    diagramType: { type: String },
    diagramCode: { type: String },
});

const Diagram = mongoose.model("Diagram", diagramSchema);
const { ChatOllama } = require('@langchain/ollama');
const { HumanMessage, ToolMessage } = require('@langchain/core/messages');
const { StateGraph, START, END } = require('@langchain/langgraph');
const { StructuredTool } = require('@langchain/core/tools');
const { z } = require('zod');

const app = express();
app.use(express.json());
app.use(cors());

const llm = new ChatOllama({
    baseUrl: "http://100.64.0.1:11434",
    model: "gpt-oss:20b",
    numCtx: 131072
});

const VALID_DIAGRAM_KEYWORDS = [
    "flowchart", "graph", "sequenceDiagram", "classDiagram",
    "stateDiagram", "erDiagram", "journey", "gantt", "pie",
    "gitGraph", "mindmap", "timeline", "block-beta"
];

function getFileLayout(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries.map(entry => ({
        label: entry.name,
        type: entry.isDirectory() ? "folder" : "file"
    }));
}

function readFile(dir, file) {
    try {
        return fs.readFileSync(`${dir}/${file}`, 'utf8');
    } catch (error) {
        console.error(`Invalid File: ${error.message}`);
        return "";
    }
}

function validateMermaid(code) {
    const firstLine = code.trim().split("\n")[0].trim();
    const keyword = VALID_DIAGRAM_KEYWORDS.find(k => firstLine.startsWith(k));
    if (!keyword) {
        return `Diagram must start with a valid Mermaid keyword such as: ${VALID_DIAGRAM_KEYWORDS.join(", ")}. Got: "${firstLine}"`;
    }
    if (code.includes("```")) {
        return `Diagram must not contain markdown fences (backticks). Remove all backtick blocks.`;
    }
    return null;
}

class ReadFileTool extends StructuredTool {
    name = "read_file";
    description = "Reads the contents of a specific file in the project directory.";

    schema = z.object({
        dir: z.string().describe("The absolute path of the directory."),
        file: z.string().describe("The file name to read.")
    });

    async _call({ dir, file }) {
        return readFile(dir, file);
    }
}

const graphStateData = {
    directory: {
        value: (x, y) => y,
        default: () => "",
    },
    diagramType: {
        value: (x, y) => y,
        default: () => "",
    },
    messages: {
        value: (x, y) => x.concat(y),
        default: () => [],
    },
    fileStructure: {
        value: (x, y) => y,
        default: () => [],
    },
    diagramCode: {
        value: (x, y) => y,
        default: () => "",
    },
    validationError: {
        value: (x, y) => y,
        default: () => "",
    },
    fileContents: {
        value: (x, y) => x.concat(y),
        default: () => [],
    },
    filesRead: {
        value: (x, y) => x + y,
        default: () => 0,
    },
    toolCalls: {
        value: (x, y) => y,
        default: () => [],
    },
}

const readFileTool = new ReadFileTool();

async function fileLayoutExtractorNode(state) {
    const fileStructure = getFileLayout(state.directory);
    const fileList = fileStructure.map(e => `${e.type === "folder" ? "/" : ""}${e.label}`).join("\n");
    const alreadyRead = state.fileContents.map(f => f.filename).join(", ") || "none";

    const userPrompt = new HumanMessage(
        `Here are the files and folders in ${state.directory}:\n${fileList}\n\n` +
        `Already read: ${alreadyRead}\n\n` +
        `Use read_file to read one important file (not a folder, not already read) needed to generate a ${state.diagramType} in Mermaid.js. ` +
        `You may read at most 3 files total. You have read ${state.filesRead} so far. If you have read 3 or enough files, do not call any tools.`
    );
    const llmWithTools = llm.bindTools([readFileTool]);
    const response = await llmWithTools.invoke([userPrompt, ...state.messages]);
    console.log("fileLayoutExtractor responded: ", response);

    return {
        fileStructure,
        messages: [response],
        toolCalls: response.tool_calls,
    };
}

async function readFileNode(state) {
    const toolCall = state.toolCalls.shift();
    console.log("Tool Call: ", toolCall);

    if (toolCall.name === "read_file") {
        const validFiles = getFileLayout(state.directory).map(e => e.label);
        const filename = validFiles.find(f => f === toolCall.args.file);

        if (!filename) {
            const message = new ToolMessage({
                content: `File "${toolCall.args.file}" not found. Valid files are: ${validFiles.join(", ")}`,
                name: toolCall.name,
                tool_call_id: toolCall.id
            });
            return { messages: message };
        }

        const toolResult = await readFileTool.invoke({ dir: state.directory, file: filename });
        console.log("Tool Result: ", filename);

        const message = new ToolMessage({
            content: JSON.stringify(toolResult),
            name: toolCall.name,
            tool_call_id: toolCall.id
        });

        return {
            messages: message,
            fileContents: [{ filename, content: toolResult }],
            filesRead: 1,
        };
    }
}

async function translateDiagramNode(state) {
    const errorContext = state.validationError
        ? `Your previous attempt failed validation with this error: "${state.validationError}". Fix it.\n\n`
        : "";

    const filesSummary = state.fileContents.map(f => f.filename).join(", ");
    const contentsBlock = state.fileContents.map(f => `--- ${f.filename} ---\n${f.content}`).join("\n\n");

    const userPrompt = new HumanMessage(
        errorContext +
        `You read these files: ${filesSummary}.\n\n${contentsBlock}\n\n` +
        `Based ONLY on the code above, generate a ${state.diagramType} in Mermaid.js for the project at ${state.directory}. ` +
        `Only include components, classes, or interactions that actually exist in the code you read. Do not invent anything. ` +
        `Your response must start with the diagram type keyword (e.g. "classDiagram", "sequenceDiagram", "erDiagram"). ` +
        `Do NOT include any markdown fences, backticks, explanation, or any text other than the raw Mermaid.js code.`
    );
    const response = await llm.invoke([...state.messages, userPrompt]);
    console.log("translateDiagram responded: ", response.content);

    return {
        messages: [response],
        diagramCode: response.content,
        validationError: "",
    };
}

async function validateCodeNode(state) {
    const error = validateMermaid(state.diagramCode);
    console.log("validateCode result: ", error || "valid");

    return {
        validationError: error || "",
    };
}

function readFileRoutingFunction(state) {
    if (state.filesRead < 3 && state.toolCalls.length > 0 && state.toolCalls[0].name === "read_file") {
        return "readFile";
    }
    return "translateDiagram";
}

function validateRoutingFunction(state) {
    if (state.validationError) {
        return "translateDiagram";
    }
    return END;
}

const workflow = new StateGraph({ channels: graphStateData });

workflow.addNode("fileLayoutExtractor", fileLayoutExtractorNode);
workflow.addNode("readFile", readFileNode);
workflow.addNode("translateDiagram", translateDiagramNode);
workflow.addNode("validateCode", validateCodeNode);

workflow.addEdge(START, "fileLayoutExtractor");
workflow.addEdge("readFile", "fileLayoutExtractor");
workflow.addEdge("translateDiagram", "validateCode");

workflow.addConditionalEdges("fileLayoutExtractor", readFileRoutingFunction,
    ["readFile", "translateDiagram"]);

workflow.addConditionalEdges("validateCode", validateRoutingFunction,
    ["translateDiagram", END]);

const graph = workflow.compile();

app.get('/diagrams', async function (req, res) {
    const diagrams = await Diagram.find();
    res.json(diagrams);
});

app.delete('/diagrams/:id', async function (req, res) {
    await Diagram.findByIdAndDelete(req.params.id);
    res.status(200).send("Diagram deleted");
});

app.post('/diagrams', async function (req, res) {
    const diagram = new Diagram({
        directory: req.body.directory,
        diagramType: req.body.diagramType,
        diagramCode: req.body.diagramCode,
    });
    diagram.save().then(function () {
        res.status(201).send("Diagram saved");
    }).catch(function (err) {
        console.error("Failed to save diagram", err);
        res.status(500).send("Something went wrong");
    });
});

app.post('/fix', async function (req, res) {
    const { diagramCode, diagramType, directory, validationError } = req.body;
    const state = {
        directory,
        diagramType,
        diagramCode,
        validationError,
        messages: [],
        fileContents: [],
        fileStructure: [],
        filesRead: 0,
        toolCalls: [],
    };
    const result = await translateDiagramNode(state);
    console.log("fix responded: ", result.diagramCode);
    res.json({ diagramCode: result.diagramCode });
});

app.post('/generate', async function (req, res) {
    const { directory, diagramType } = req.body;
    const state = await graph.invoke({ directory, diagramType });
    console.log("Files read: ", state.fileContents.map(f => f.filename));
    console.log("Diagram Code: ", state.diagramCode);
    res.json({
        fileStructure: state.fileStructure,
        fileContents: state.fileContents,
        diagramCode: state.diagramCode,
    });
});

app.listen(8080, function () {
    console.log('Server listening on port 8080');
});
