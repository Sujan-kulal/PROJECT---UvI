from flask import Flask, request, jsonify
from flask_cors import CORS
from flask_socketio import SocketIO, join_room, leave_room, emit
from models import db, User, Match
import requests, html, random

app = Flask(__name__)
app.config['SECRET_KEY'] = 'secret'
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///database.db'

CORS(app)
db.init_app(app)
socketio = SocketIO(app, cors_allowed_origins="*")

with app.app_context():
    db.create_all()

# Game state trackers
players_waiting = {}
scores = {}
answers_status = {}
timers = {}
next_click_status = {}

def get_question():
    res = requests.get("https://opentdb.com/api.php?amount=1&type=multiple").json()
    q = res['results'][0]
    question = html.unescape(q['question'])
    correct_answer = html.unescape(q['correct_answer'])
    options = [html.unescape(ans) for ans in q['incorrect_answers']] + [correct_answer]
    random.shuffle(options)
    return {
        "question": question,
        "options": options,
        "answer": options.index(correct_answer)
    }

@app.route("/signup", methods=["POST"])
def signup():
    data = request.json
    if User.query.filter_by(username=data['username']).first():
        return jsonify({"success": False, "message": "Username exists"})

    user = User(username=data['username'], password=data['password'])
    db.session.add(user)
    db.session.commit()
    return jsonify({"success": True, "message": "Account created"})

@app.route("/login", methods=["POST"])
def login():
    data = request.json
    user = User.query.filter_by(username=data['username'], password=data['password']).first()
    if user:
        return jsonify({
            "success": True,
            "user": {
                "username": user.username,
                "wins": user.wins,
                "losses": user.losses
            }
        })
    return jsonify({"success": False, "message": "Invalid credentials"})

@app.route("/history/<username>")
def history(username):
    matches = Match.query.filter(
        (Match.player1 == username) | (Match.player2 == username)
    ).order_by(Match.id.desc()).limit(10).all()

    return jsonify([{
        "player1": m.player1,
        "player2": m.player2,
        "winner": m.winner,
        "score": m.score,
        "date": m.date.strftime("%Y-%m-%d %H:%M:%S")
    } for m in matches])

@socketio.on("find_opponent")
def find_opponent(data):
    username = data["username"]

    if players_waiting:
        opponent, room = players_waiting.popitem()
        join_room(room)

        q = get_question()

        scores[room] = {username: 0, opponent: 0}
        answers_status[room] = {username: False, opponent: False}
        next_click_status[room] = set()
        timers[room] = {
            "running": True,
            "player1": opponent,
            "player2": username,
            "first_correct": None,
            "question_count": 1
        }

        emit("game_start", {
            "room": room,
            "question": q,
            "player1_username": opponent,
            "player2_username": username,
            "question_number": 1
        }, room=room)

        socketio.start_background_task(question_timer, room)

    else:
        room = username + "_room"
        players_waiting[username] = room
        join_room(room)
        emit("message", {"text": f"{username} is searching for opponent..."}, room=room)

@socketio.on("submit_answer")
def submit_answer(data):
    room = data["room"]
    username = data["username"]
    selected = data["selectedIndex"]
    correct = data["correctAnswerIndex"]

    if room not in timers or not timers[room]["running"]:
        return

    timers[room].setdefault("answers", {})[username] = selected
    answers_status[room][username] = True

    # Only award points for correct answers (not for timeouts with -1)
    correct_bool = selected == correct and selected != -1

    if correct_bool and timers[room].get("first_correct") is None:
        timers[room]["first_correct"] = username
        scores[room][username] += 1

    # Check if game is over (someone reached 3 points)
    game_over = any(score >= 3 for score in scores[room].values())
    winner = None
    
    if game_over:
        winner = max(scores[room], key=scores[room].get)
        timers[room]["running"] = False

    # Send result to all players in room
    emit("question_result", {
        "correct": correct_bool,
        "correctAnswerIndex": correct,
        "selectedIndex": selected,
        "scores": scores[room],
        "gameOver": game_over,
        "winner": winner
    }, room=room)

    # If game is over, update history and clean up
    if game_over:
        update_history(room, winner)
        clean_room(room)
        return

    # Only check for both_answered if game is not over
    if all(answers_status[room].values()):
        timers[room]["running"] = False
        emit("both_answered", {}, room=room)

@socketio.on("next_question")
def next_question(data):
    room = data["room"]
    username = data["username"]

    # Check if room still exists and game is not over
    if room not in timers:
        return

    next_click_status.setdefault(room, set()).add(username)

    if len(next_click_status[room]) >= 2:
        next_click_status[room] = set()

        p1 = timers[room]["player1"]
        p2 = timers[room]["player2"]

        # Reset answers status for next question
        answers_status[room] = {p1: False, p2: False}
        
        # Update timer state for next question
        timers[room].update({
            "running": True,
            "answers": {},
            "first_correct": None,
            "question_count": timers[room]["question_count"] + 1
        })

        q = get_question()

        emit("next_question", {
            "question": q,
            "question_number": timers[room]["question_count"]
        }, room=room)

        socketio.start_background_task(question_timer, room)

def question_timer(room):
    for sec in range(30):
        if room not in timers or not timers[room]["running"]:
            break
        socketio.emit("timer_tick", {"time": 30 - sec}, room=room)
        socketio.sleep(1)

    if room in timers and timers[room]["running"]:
        timers[room]["running"] = False
        
        # When timer expires, mark any unanswered players as having "answered" with -1
        p1 = timers[room]["player1"]
        p2 = timers[room]["player2"]
        
        for player in [p1, p2]:
            if not answers_status[room].get(player, False):
                answers_status[room][player] = True
                timers[room].setdefault("answers", {})[player] = -1
        
        socketio.emit("time_up", {}, room=room)
        
        # Always emit both_answered when timer expires to ensure next button shows
        socketio.emit("both_answered", {}, room=room)

def update_history(room, winner):
    if room not in timers:
        return
        
    p1 = timers[room]["player1"]
    p2 = timers[room]["player2"]

    match = Match(
        player1=p1,
        player2=p2,
        winner=winner,
        score=f"{scores[room][p1]}-{scores[room][p2]}"
    )
    db.session.add(match)

    winner_user = User.query.filter_by(username=winner).first()
    loser = p1 if winner != p1 else p2
    loser_user = User.query.filter_by(username=loser).first()

    if winner_user:
        winner_user.wins += 1
    if loser_user:
        loser_user.losses += 1

    db.session.commit()

@socketio.on("leave_game")
def leave_game(data):
    room = data["room"]
    username = data.get("username")

    leave_room(room)

    # Notify opponent
    if room in timers:
        p1 = timers[room]["player1"]
        p2 = timers[room]["player2"]
        opponent = p1 if username == p2 else p2
        emit("opponent_left", {"opponent": username}, to=opponent)

    clean_room(room)

    # Let user know they've left
    emit("left_game", {"message": "You left the game"}, to=request.sid)




@socketio.on("time_up")
def handle_time_up(data):
    room = data["room"]
    username = data["username"]
    
    if room not in timers:
        return
        

# Clean up all room-related data
def clean_room(room):
    timers.pop(room, None)
    scores.pop(room, None)
    answers_status.pop(room, None)
    next_click_status.pop(room, None)

if __name__ == "__main__":
    socketio.run(app, host="0.0.0.0", port=5000)