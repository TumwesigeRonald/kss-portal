/* ---------------------------------------------------------------
   AUTO COMMENTS — Class Teacher's and Headteacher's report card
   comments, generated from the learner's actual performance.

   Pure functions only: no DOM, no storage, no network. Everything
   the generator needs is passed in, so it can never alter marks,
   grading or attendance — it only reads them.

   Public API (attached to window.AutoComments):
     AutoComments.generate(input) -> { classTeacher, headteacher }

   input = {
     id:            student id (used only to vary the wording)
     name:          learner's name (used in the class teacher's comment)
     gender:        'Male' | 'Female' | anything else (pronouns)
     isALevel:      true for S.5/S.6 (80/70/60/50 bands), else O-Level (75/65/55/45)
     term, year:    used only to vary the wording
     subjects:      [{ name, score }]  graded subjects only (score 0-100)
     (attendance and previous-term results are deliberately NOT used)
   }

   Wording is chosen deterministically (hash of id+term+year), so the
   same learner always gets the same text for the same marks, while
   neighbours on a class list don't all read identically.
   --------------------------------------------------------------- */
(function () {
    'use strict';

    var O_BANDS = [75, 65, 55, 45];
    var A_BANDS = [80, 70, 60, 50];
    var GRADES = ['A', 'B', 'C', 'D', 'E'];

    function bandIndex(score, isALevel) {
        var b = isALevel ? A_BANDS : O_BANDS;
        for (var i = 0; i < b.length; i++) if (score >= b[i]) return i;
        return 4;
    }

    function hash(str) {
        var h = 5381;
        for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
        return Math.abs(h);
    }

    function pick(options, seed, salt) {
        return options[hash(seed + '|' + salt) % options.length];
    }

    function pronouns(gender) {
        if (gender === 'Male') return { sub: 'he', obj: 'him', pos: 'his', Sub: 'He', Pos: 'His', noun: 'The learner' };
        if (gender === 'Female') return { sub: 'she', obj: 'her', pos: 'her', Sub: 'She', Pos: 'Her', noun: 'The learner' };
        return { sub: 'the learner', obj: 'the learner', pos: 'the learner’s', Sub: 'The learner', Pos: 'The learner’s', noun: 'The learner' };
    }

    function joinNames(names) {
        if (names.length <= 1) return names.join('');
        return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    }

    function titleCase(s) {
        return String(s).toLowerCase().replace(/(^|[\s(\/-])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
    }

    // Everything the two comments are built from, computed once.
    function analyse(input) {
        var isA = !!input.isALevel;
        var subs = (input.subjects || []).filter(function (s) { return typeof s.score === 'number' && !isNaN(s.score); });
        if (!subs.length) return null;

        var avg = subs.reduce(function (t, s) { return t + s.score; }, 0) / subs.length;
        var band = bandIndex(avg, isA);
        var sorted = subs.slice().sort(function (a, b) { return b.score - a.score; });

        var strong = sorted.filter(function (s) { return bandIndex(s.score, isA) <= 1; }).slice(0, 2);
        // weakest first, only genuinely weak ones (D or E)
        var weak = sorted.slice().reverse().filter(function (s) { return bandIndex(s.score, isA) >= 3; }).slice(0, 2);
        var failing = subs.filter(function (s) { return bandIndex(s.score, isA) === 4; }).length;

        var change = (typeof input.prevAvg === 'number' && !isNaN(input.prevAvg)) ? avg - input.prevAvg : null;
        var trend = change === null ? 'none' : change >= 3 ? 'up' : change <= -3 ? 'down' : 'steady';

        var attPct = (typeof input.attendancePct === 'number' && input.attendanceTotal > 0) ? input.attendancePct : null;
        var attendance = attPct === null ? 'none' : attPct >= 90 ? 'good' : attPct >= 75 ? 'fair' : 'poor';

        return {
            isA: isA, avg: avg, avgText: avg.toFixed(1), band: band, grade: GRADES[band],
            strong: strong, weak: weak, failing: failing, count: subs.length,
            change: change, trend: trend, attPct: attPct, attendance: attendance,
            seed: String(input.id || '') + '|' + String(input.term || '') + '|' + String(input.year || '')
        };
    }

    // Length budgets (characters). The report card is one fixed A4 page and the
    // comment lines share their row with the QR code, so the 
    // comment is kept to ~2 printed lines and the headteacher's to 1.
    // Optional sentences are dropped (lowest priority first) to stay inside.
    var MAX_CT_O = 165, MAX_CT_A = 140;   // A-level prints in a larger font
    var MAX_HT = 92;     // one printed line (headteacher lines are all within this)

    // Three levels, taken from the overall grade:
    //   strong  = A or B,  growing = C,  needs = D or E
    function level(a) { return a.band <= 1 ? 0 : a.band === 2 ? 1 : 2; }

    /* ---------------- Class Teacher's comment ---------------- */
    function classTeacherComment(a, p, name) {
        var seed = a.seed, N = name, lv = level(a), parts = [];

        var main = [
            [
                N + ' participates actively in class, completes assignments on time, and treats peers and staff with respect.',
                N + ' is a focused and disciplined learner who contributes well in lessons and keeps up with all class work.',
                N + ' works consistently, takes an active part in lessons and sets a good example for classmates.'
            ],
            [
                N + ' has shown steady improvement in classwork and cooperation this term; continued practice will build even greater confidence.',
                N + ' is making steady progress and takes part in lessons; more practice and revision will lift the results further.',
                N + ' works fairly well in class; with more consistent effort and practice, ' + p.sub + ' can achieve even more.'
            ],
            [
                N + ' has good potential, but needs to stay on task during independent work and follow instructions more closely.',
                N + ' needs to pay closer attention in class, complete all assignments on time and ask for help when stuck.',
                N + ' must put in more effort in class and revise regularly to improve.'
            ]
        ];
        parts.push(pick(main[lv], seed, 'ct-main'));

        // Optional sentences, highest priority first: support note (very low
        // overall only), then strong subjects. Weak/failed subjects are never named. Each is added only if it still fits.
        var optional = [];
        if (a.band === 4) optional.push('Close guidance and extra support are recommended.');
        if (a.strong.length && lv <= 1) {
            var sn = joinNames(a.strong.map(function (s) { return titleCase(s.name); }));
            optional.push(pick([
                'Particularly good progress in ' + sn + '.',
                'Doing very well in ' + sn + '.',
                'Strongest in ' + sn + ' \u2014 keep it up.'
            ], seed, 'ct-strong'));
        }
        var text = parts[0];
        optional.forEach(function (sentence) {
            if ((text + ' ' + sentence).length <= (a.isA ? MAX_CT_A : MAX_CT_O)) text += ' ' + sentence;
        });
        return text;
    }

    /* ---------------- Headteacher's comment ---------------- */
    function headteacherComment(a, p) {
        var seed = a.seed, lv = level(a);
        var lines = [
            [
                'An impressive overall performance this term. Keep up the high standards and discipline.',
                'Excellent work this term. Maintain the discipline and aim even higher.',
                'A commendable performance. Keep up the high standards.'
            ],
            [
                'Encouraging progress this term. Maintain this momentum and aim even higher next term.',
                'A fair performance with good potential. Aim for stronger results next term.',
                'Steady work this term. Stay focused and aim higher next term.'
            ],
            [
                'A fair effort, but results can be stronger. More consistent study habits are encouraged.',
                'There is room for much improvement. Greater focus and regular revision are encouraged.',
                'Results can be better. Work harder and seek help from your teachers next term.'
            ]
        ];
        var text = pick(lines[lv], seed, 'ht-main');
        if (a.band === 4) {
            text = pick([
                'Results are well below expectation. Much more effort and close follow-up are needed.',
                'Performance is below standard. Greater effort and regular revision are needed next term.'
            ], seed, 'ht-low');
        }
        return text;
    }

    function generate(input) {
        var a = analyse(input || {});
        if (!a) return { classTeacher: '', headteacher: '' };
        var p = pronouns(input.gender);
        var name = titleCase(String(input.name || '').trim().split(/\s+/).slice(0, 2).join(' ')) || 'The learner';
        return { classTeacher: classTeacherComment(a, p, name), headteacher: headteacherComment(a, p) };
    }

    window.AutoComments = { generate: generate };
})();
