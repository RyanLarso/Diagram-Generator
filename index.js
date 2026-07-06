Vue.createApp({
    data: function () {
        return {
            currentPage: "home",

            directoryPath: "",
            selectedDiagramType: "",
            diagramTypes: [
                "Component Diagram",
                "Entity-Relationship Diagram",
                "Sequence Diagram"
            ],

            fileStructure: [],
            diagramCode: "",

            savedDiagrams: [],

            loading: false,
            loadingMessage: "",

            savedToast: false,
        };
    },

    methods: {
        goClicked: function () {
            if (!this.directoryPath || !this.selectedDiagramType) {
                alert("Please enter a directory path and choose a diagram type.");
                return;
            }
            this.loading = true;
            this.loadingMessage = "Analyzing codebase...";
            fetch("http://localhost:8080/generate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    directory: this.directoryPath,
                    diagramType: this.selectedDiagramType
                })
            }).then(response => {
                response.json().then(result => {
                    console.log(result);
                    this.fileStructure = result.fileStructure;
                    this.diagramCode = result.diagramCode;
                    this.loading = false;
                    this.currentPage = "diagram";
                    this.$nextTick(() => {
                        this.renderDiagram(result.diagramCode);
                    });
                });
            });
        },

        renderDiagram: function (code) {
            mermaid.parse(code).then(() => {
                const el = document.getElementById("diagram-render");
                el.removeAttribute("data-processed");
                el.innerHTML = code;
                mermaid.run({ nodes: [el] });
            }).catch(err => {
                console.log("Mermaid error, sending to /fix: ", err.message);
                fetch("http://localhost:8080/fix", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        diagramCode: code,
                        diagramType: this.selectedDiagramType,
                        directory: this.directoryPath,
                        validationError: err.message
                    })
                }).then(response => {
                    response.json().then(result => {
                        this.diagramCode = result.diagramCode;
                        this.renderDiagram(result.diagramCode);
                    });
                });
            });
        },

        goHistory: function () {
            this.currentPage = "history";
            fetch("http://localhost:8080/diagrams").then(response => {
                response.json().then(result => {
                    this.savedDiagrams = result;
                    this.$nextTick(() => {
                        this.renderHistoryDiagrams();
                    });
                });
            });
        },

        renderHistoryDiagrams: function () {
            this.savedDiagrams.forEach(item => {
                const el = document.getElementById("history-diagram-" + item._id);
                if (!el) return;
                mermaid.render("mermaid-hist-" + item._id, item.diagramCode).then(result => {
                    el.innerHTML = result.svg;
                }).catch(err => {
                    console.log("History diagram render error:", err.message);
                });
            });
        },

        openDiagram: function (item) {
            this.selectedDiagramType = item.diagramType;
            this.directoryPath = item.directory;
            this.diagramCode = item.diagramCode;
            this.fileStructure = [];
            this.currentPage = "diagram";
            this.$nextTick(() => {
                this.renderDiagram(item.diagramCode);
            });
        },

        goBack: function () {
            this.currentPage = "home";
        },

        differentDiagram: function () {
            const current = this.diagramTypes.indexOf(this.selectedDiagramType);
            const next = (current + 1) % this.diagramTypes.length;
            this.selectedDiagramType = this.diagramTypes[next];
            this.loading = true;
            this.loadingMessage = "Generating new diagram...";
            fetch("http://localhost:8080/generate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    directory: this.directoryPath,
                    diagramType: this.selectedDiagramType
                })
            }).then(response => {
                response.json().then(result => {
                    console.log(result);
                    this.fileStructure = result.fileStructure;
                    this.diagramCode = result.diagramCode;
                    this.loading = false;
                    this.$nextTick(() => {
                        this.renderDiagram(result.diagramCode);
                    });
                });
            });
        },

        saveDiagram: function () {
            fetch("http://localhost:8080/diagrams", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    directory: this.directoryPath,
                    diagramType: this.selectedDiagramType,
                    diagramCode: this.diagramCode,
                })
            }).then(response => {
                if (response.status == 201) {
                    this.savedDiagrams.push({
                        name: this.selectedDiagramType,
                        path: this.directoryPath,
                        diagramCode: this.diagramCode,
                    });
                    this.savedToast = true;
                    setTimeout(() => { this.savedToast = false; }, 2500);
                }
            });
        },

        deleteDiagram: function (index) {
            const id = this.savedDiagrams[index]._id;
            fetch(`http://localhost:8080/diagrams/${id}`, {
                method: "DELETE"
            }).then(response => {
                if (response.ok) {
                    this.savedDiagrams.splice(index, 1);
                }
            });
        },

    },

    created: function () {
        // runs when the app loads
    }
}).mount("#app");
