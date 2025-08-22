document.addEventListener('DOMContentLoaded', () => {
    const socket = io("http://localhost:5000");

    // State variables
    let currentRoom = "";
    let currentQuestionData = null;
    let timerInterval;
    let timeLeft = 30;
    let hasAnswered = false;
    let nextClicked = false;
    let clickedButton = null;
    let userSelectedIndex = -1;
    let opponentLeftOnce = false; // NEW

    // UI Elements
    const timerDisplay = document.getElementById("timer-display");
    const loginBtn = document.getElementById("login-btn");
    const signupBtn = document.getElementById("signup-btn");
    const startQuizBtn = document.getElementById("start-quiz-btn");
    const logoutBtn = document.getElementById("logout-btn"); // NEW
    const nextQuestionBtn = document.getElementById("next-question-btn");

    const leaveBtn = document.createElement("button");
    leaveBtn.innerText = "Leave Game";
    leaveBtn.className = "btn btn-secondary mt-4";
    leaveBtn.onclick = leaveGame;
    document.getElementById("quiz-screen").appendChild(leaveBtn);

    // Event Listeners
    loginBtn.onclick = handleLogin;
    signupBtn.onclick = handleSignup;
    startQuizBtn.onclick = findOpponent;
    logoutBtn.onclick = handleLogout;
    nextQuestionBtn.onclick = sendNextQuestion;

    // Socket Events
    socket.on("message", data => startQuizBtn.innerText = data.text);
    socket.on("game_start", handleGameStart);
    socket.on("question_result", handleQuestionResult);
    socket.on("next_question", data => loadQuestion(data.question));
    socket.on("opponent_left", handleOpponentLeft);
    socket.on("both_answered", showNextButton);
    socket.on("time_up", () => {
        clearInterval(timerInterval);
        timerDisplay.innerText = "Time's up!";
        if (!hasAnswered) handleAnswer(-1, null);
        showNextButton();
    });
    socket.on("timer_tick", data => {
        timeLeft = data.time;
        timerDisplay.innerText = timeLeft;
    });

    // Auth Functions
    async function handleLogin() {
        const username = document.getElementById("username").value;
        const password = document.getElementById("password").value;

        if (!username || !password) return alert("Enter username and password");

        try {
            const res = await fetch("http://localhost:5000/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username, password })
            });

            const data = await res.json();
            if (data.success) {
                localStorage.setItem("username", username);
                showLobby(data.user);
            } else alert(data.message);
        } catch (error) {
            console.error("Login error:", error);
            alert("Server unavailable on port 5000.");
        }
    }

    async function handleSignup() {
        const username = document.getElementById("username").value;
        const password = document.getElementById("password").value;

        if (!username || !password) return alert("Enter username and password");

        try {
            const res = await fetch("http://localhost:5000/signup", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username, password })
            });

            const data = await res.json();
            alert(data.message);
        } catch (error) {
            console.error("Signup error:", error);
            alert("Server unavailable on port 5000.");
        }
    }

    function handleLogout() {
        localStorage.removeItem("username");
        document.getElementById("lobby-screen").classList.add("hidden");
        document.getElementById("login-screen").classList.remove("hidden");
    }

    // Game Flow
    function showLobby(user) {
        document.getElementById("login-screen").classList.add("hidden");
        document.getElementById("quiz-screen").classList.add("hidden");
        document.getElementById("lobby-screen").classList.remove("hidden");

        document.getElementById("logged-user").innerText = user.username;
        document.getElementById("user-score").innerText = `${user.wins} wins | ${user.losses} losses`;
    }

    function findOpponent() {
        const username = localStorage.getItem("username");
        socket.emit("find_opponent", { username });
        startQuizBtn.disabled = true;
        startQuizBtn.innerText = "Searching...";
    }

    function handleGameStart(data) {
        currentRoom = data.room;
        currentQuestionData = data.question;
        opponentLeftOnce = false; // Reset on new game

        document.getElementById("lobby-screen").classList.add("hidden");
        document.getElementById("quiz-screen").classList.remove("hidden");
        document.getElementById("winner-display").classList.add("hidden");

        document.getElementById("player1-score").innerText = "0";
        document.getElementById("player2-score").innerText = "0";

        const currentUsername = localStorage.getItem("username");
        const opponent = data.player1_username === currentUsername ? data.player2_username : data.player1_username;
        document.getElementById("player2-name").innerText = opponent;

        loadQuestion(currentQuestionData);
    }

    function loadQuestion(q) {
        hasAnswered = false;
        nextClicked = false;
        clickedButton = null;
        userSelectedIndex = -1;

        nextQuestionBtn.classList.add("hidden");
        nextQuestionBtn.innerText = "Next Question";
        document.getElementById("result-feedback").classList.add("hidden");

        timerDisplay.classList.remove("hidden");
        document.getElementById("question-text").innerText = q.question;

        document.querySelectorAll(".answer-btn").forEach((btn, i) => {
            btn.classList.remove("correct", "incorrect");
            btn.style.background = "";
            btn.style.color = "";
            btn.style.pointerEvents = "";
            btn.disabled = false;
            btn.innerText = q.options[i];
            btn.onclick = () => handleAnswer(i, btn);
        });

        startTimer(30);
    }

    function startTimer(seconds) {
        timeLeft = seconds;
        timerDisplay.innerText = timeLeft;

        if (timerInterval) clearInterval(timerInterval);

        timerInterval = setInterval(() => {
            timeLeft--;
            timerDisplay.innerText = timeLeft;

            if (timeLeft <= 0) {
                clearInterval(timerInterval);
                timerDisplay.innerText = "Time's up!";
                if (!hasAnswered) handleAnswer(-1, null);
            }
        }, 1000);
    }

    function handleAnswer(selectedIndex, button) {
        if (hasAnswered) return;
        hasAnswered = true;
        clickedButton = button;
        userSelectedIndex = selectedIndex;

        if (timerInterval) clearInterval(timerInterval);

        document.querySelectorAll(".answer-btn").forEach(btn => btn.disabled = true);

        socket.emit("submit_answer", {
            room: currentRoom,
            username: localStorage.getItem("username"),
            selectedIndex,
            correctAnswerIndex: currentQuestionData.answer
        });
    }

    function handleQuestionResult(data) {
        if (!hasAnswered) return;

        document.querySelectorAll(".answer-btn").forEach((btn, i) => {
            btn.classList.remove("correct", "incorrect");

            if (i === data.correctAnswerIndex) {
                btn.style.background = "#16a34a";
                btn.style.color = "white";
                btn.classList.add("correct");
            } else if (i === userSelectedIndex && userSelectedIndex !== data.correctAnswerIndex) {
                btn.style.background = "#dc2626";
                btn.style.color = "white";
                btn.classList.add("incorrect");
            }

            btn.style.pointerEvents = "none";
        });

        const username = localStorage.getItem("username");
        document.getElementById("player1-score").innerText = data.scores[username] || 0;
        document.getElementById("player2-score").innerText = data.scores[document.getElementById("player2-name").innerText] || 0;

        document.getElementById("result-feedback").classList.remove("hidden");

        if (data.gameOver) {
            document.getElementById("winner-display").classList.remove("hidden");
            document.getElementById("winner-text").innerText = `${data.winner} Wins!`;
            nextQuestionBtn.classList.add("hidden");
            clearInterval(timerInterval);

            document.getElementById("answer-container").classList.add("hidden");
            document.getElementById("timer-display").classList.add("hidden");
            document.getElementById("result-feedback").classList.add("hidden");
            sendNextQuestion(user)
        }
    }

    function showNextButton() {
        clearInterval(timerInterval);
        nextQuestionBtn.classList.remove("hidden");
    }

    function sendNextQuestion() {
        if (nextClicked) return;
        nextClicked = true;
        nextQuestionBtn.innerText = "Waiting for Opponent...";

        socket.emit("next_question", {
            room: currentRoom,
            username: localStorage.getItem("username")
        });
    }

    function leaveGame() {
        socket.emit("leave_game", { room: currentRoom });

        currentRoom = "";
        currentQuestionData = null;
        hasAnswered = false;
        nextClicked = false;
        clickedButton = null;
        userSelectedIndex = -1;
        opponentLeftOnce = false;

        document.getElementById("quiz-screen").classList.add("hidden");
        document.getElementById("lobby-screen").classList.remove("hidden");
        document.getElementById("winner-display").classList.add("hidden");

        nextQuestionBtn.classList.add("hidden");
        document.getElementById("answer-container").classList.remove("hidden");
        document.getElementById("timer-display").classList.remove("hidden");
        document.getElementById("result-feedback").classList.add("hidden");

        clearInterval(timerInterval);
        startQuizBtn.disabled = false;
        startQuizBtn.innerText = "Find Opponent";
    }

    function handleOpponentLeft() {
        if (opponentLeftOnce) return;
        opponentLeftOnce = true;
        alert("Opponent left the game.");
        leaveGame();
    }
}); 