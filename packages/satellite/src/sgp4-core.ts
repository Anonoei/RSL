// @ts-nocheck
/*
 * SGP4 / SDP4 propagator, translated mechanically (tools/transpile_sgp4.py) from the C++ reference code of
 * Vallado, Crawford, Hujsak and Kelso, "Revisiting Spacetrack Report #3", AIAA 2006-6753, as distributed by
 * CelesTrak. Variable names follow the original. Verified against its published ephemerides (tests/sgp4.test.js).
 *
 * Source: https://celestrak.org/publications/AIAA/2006-6753/. Its authors state that there is no license on the code
 * and that it may be used for any purpose; they ask for this citation and link. See THIRD-PARTY.md.
 */
const { sin, cos, sqrt, pow, floor, atan2 } = Math, fabs = Math.abs, pi = Math.PI;
const fmod = (a, b) => a % b;

function dpper(o, e3, ee2, peo, pgho, pho, pinco, plo, se2, se3, sgh2, sgh3, sgh4, sh2, sh3, si2, si3, sl2, sl3, sl4, t, xgh2, xgh3, xgh4, xh2, xh3, xi2, xi3, xl2, xl3, xl4, zmol, zmos, inclo, init, opsmode) {
		const twopi = 2.0 * pi;
		let alfdp = 0, betdp = 0, cosip = 0, cosop = 0, dalf = 0, dbet = 0, dls = 0, f2 = 0, f3 = 0, pe = 0, pgh = 0, ph = 0, pinc = 0, pl = 0, sel = 0, ses = 0, sghl = 0, sghs = 0, shll = 0, shs = 0, sil = 0, sinip = 0, sinop = 0, sinzf = 0, sis = 0, sll = 0, sls = 0, xls = 0, xnoh = 0, zf = 0, zm = 0, zel = 0, zes = 0, znl = 0, zns = 0;
		zns = 1.19459e-5;
		zes = 0.01675;
		znl = 1.5835218e-4;
		zel = 0.05490;
		zm = zmos + zns * t;
		if (init == 'y')
			zm = zmos;
		zf = zm + 2.0 * zes * sin(zm);
		sinzf = sin(zf);
		f2 = 0.5 * sinzf * sinzf - 0.25;
		f3 = -0.5 * sinzf * cos(zf);
		ses = se2* f2 + se3 * f3;
		sis = si2 * f2 + si3 * f3;
		sls = sl2 * f2 + sl3 * f3 + sl4 * sinzf;
		sghs = sgh2 * f2 + sgh3 * f3 + sgh4 * sinzf;
		shs = sh2 * f2 + sh3 * f3;
		zm = zmol + znl * t;
		if (init == 'y')
			zm = zmol;
		zf = zm + 2.0 * zel * sin(zm);
		sinzf = sin(zf);
		f2 = 0.5 * sinzf * sinzf - 0.25;
		f3 = -0.5 * sinzf * cos(zf);
		sel = ee2 * f2 + e3 * f3;
		sil = xi2 * f2 + xi3 * f3;
		sll = xl2 * f2 + xl3 * f3 + xl4 * sinzf;
		sghl = xgh2 * f2 + xgh3 * f3 + xgh4 * sinzf;
		shll = xh2 * f2 + xh3 * f3;
		pe = ses + sel;
		pinc = sis + sil;
		pl = sls + sll;
		pgh = sghs + sghl;
		ph = shs + shll;
		if (init == 'n')
		{
			pe = pe - peo;
			pinc = pinc - pinco;
			pl = pl - plo;
			pgh = pgh - pgho;
			ph = ph - pho;
			o.inclp = o.inclp + pinc;
			o.ep = o.ep + pe;
			sinip = sin(o.inclp);
			cosip = cos(o.inclp);
			if (o.inclp >= 0.2)
			{
				ph = ph / sinip;
				pgh = pgh - cosip * ph;
				o.argpp = o.argpp + pgh;
				o.nodep = o.nodep + ph;
				o.mp = o.mp + pl;
			}
			else
			{
				sinop = sin(o.nodep);
				cosop = cos(o.nodep);
				alfdp = sinip * sinop;
				betdp = sinip * cosop;
				dalf = ph * cosop + pinc * cosip * sinop;
				dbet = -ph * sinop + pinc * cosip * cosop;
				alfdp = alfdp + dalf;
				betdp = betdp + dbet;
				o.nodep = fmod(o.nodep, twopi);
				if ((o.nodep < 0.0) && (opsmode == 'a'))
					o.nodep = o.nodep + twopi;
				xls = o.mp + o.argpp + cosip * o.nodep;
				dls = pl + pgh - pinc * o.nodep * sinip;
				xls = xls + dls;
				xnoh = o.nodep;
				o.nodep = atan2(alfdp, betdp);
				if ((o.nodep < 0.0) && (opsmode == 'a'))
					o.nodep = o.nodep + twopi;
				if (fabs(xnoh - o.nodep) > pi)
					if (o.nodep < xnoh)
						o.nodep = o.nodep + twopi;
					else
						o.nodep = o.nodep - twopi;
				o.mp = o.mp + pl;
				o.argpp = xls - o.mp - cosip * o.nodep;
			}
		}
	
}

function dscom(o, epoch, ep, argpp, tc, inclp, nodep, np) {
		const zes = 0.01675;
		const zel = 0.05490;
		const c1ss = 2.9864797e-6;
		const c1l = 4.7968065e-7;
		const zsinis = 0.39785416;
		const zcosis = 0.91744867;
		const zcosgs = 0.1945905;
		const zsings = -0.98088458;
		const twopi = 2.0 * pi;
		let lsflg = 0;
		let a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0, a8 = 0, a9 = 0, a10 = 0, betasq = 0, cc = 0, ctem = 0, stem = 0, x1 = 0, x2 = 0, x3 = 0, x4 = 0, x5 = 0, x6 = 0, x7 = 0, x8 = 0, xnodce = 0, xnoi = 0, zcosg = 0, zcosgl = 0, zcosh = 0, zcoshl = 0, zcosi = 0, zcosil = 0, zsing = 0, zsingl = 0, zsinh = 0, zsinhl = 0, zsini = 0, zsinil = 0, zx = 0, zy = 0;
		o.nm = np;
		o.em = ep;
		o.snodm = sin(nodep);
		o.cnodm = cos(nodep);
		o.sinomm = sin(argpp);
		o.cosomm = cos(argpp);
		o.sinim = sin(inclp);
		o.cosim = cos(inclp);
		o.emsq = o.em * o.em;
		betasq = 1.0 - o.emsq;
		o.rtemsq = sqrt(betasq);
		o.peo = 0.0;
		o.pinco = 0.0;
		o.plo = 0.0;
		o.pgho = 0.0;
		o.pho = 0.0;
		o.day = epoch + 18261.5 + tc / 1440.0;
		xnodce = fmod(4.5236020 - 9.2422029e-4 * o.day, twopi);
		stem = sin(xnodce);
		ctem = cos(xnodce);
		zcosil = 0.91375164 - 0.03568096 * ctem;
		zsinil = sqrt(1.0 - zcosil * zcosil);
		zsinhl = 0.089683511 * stem / zsinil;
		zcoshl = sqrt(1.0 - zsinhl * zsinhl);
		o.gam = 5.8351514 + 0.0019443680 * o.day;
		zx = 0.39785416 * stem / zsinil;
		zy = zcoshl * ctem + 0.91744867 * zsinhl * stem;
		zx = atan2(zx, zy);
		zx = o.gam + zx - xnodce;
		zcosgl = cos(zx);
		zsingl = sin(zx);
		zcosg = zcosgs;
		zsing = zsings;
		zcosi = zcosis;
		zsini = zsinis;
		zcosh = o.cnodm;
		zsinh = o.snodm;
		cc = c1ss;
		xnoi = 1.0 / o.nm;
		for (lsflg = 1; lsflg <= 2; lsflg++)
		{
			a1 = zcosg * zcosh + zsing * zcosi * zsinh;
			a3 = -zsing * zcosh + zcosg * zcosi * zsinh;
			a7 = -zcosg * zsinh + zsing * zcosi * zcosh;
			a8 = zsing * zsini;
			a9 = zsing * zsinh + zcosg * zcosi * zcosh;
			a10 = zcosg * zsini;
			a2 = o.cosim * a7 + o.sinim * a8;
			a4 = o.cosim * a9 + o.sinim * a10;
			a5 = -o.sinim * a7 + o.cosim * a8;
			a6 = -o.sinim * a9 + o.cosim * a10;
			x1 = a1 * o.cosomm + a2 * o.sinomm;
			x2 = a3 * o.cosomm + a4 * o.sinomm;
			x3 = -a1 * o.sinomm + a2 * o.cosomm;
			x4 = -a3 * o.sinomm + a4 * o.cosomm;
			x5 = a5 * o.sinomm;
			x6 = a6 * o.sinomm;
			x7 = a5 * o.cosomm;
			x8 = a6 * o.cosomm;
			o.z31 = 12.0 * x1 * x1 - 3.0 * x3 * x3;
			o.z32 = 24.0 * x1 * x2 - 6.0 * x3 * x4;
			o.z33 = 12.0 * x2 * x2 - 3.0 * x4 * x4;
			o.z1 = 3.0 *  (a1 * a1 + a2 * a2) + o.z31 * o.emsq;
			o.z2 = 6.0 *  (a1 * a3 + a2 * a4) + o.z32 * o.emsq;
			o.z3 = 3.0 *  (a3 * a3 + a4 * a4) + o.z33 * o.emsq;
			o.z11 = -6.0 * a1 * a5 + o.emsq *  (-24.0 * x1 * x7 - 6.0 * x3 * x5);
			o.z12 = -6.0 *  (a1 * a6 + a3 * a5) + o.emsq *
				(-24.0 * (x2 * x7 + x1 * x8) - 6.0 * (x3 * x6 + x4 * x5));
			o.z13 = -6.0 * a3 * a6 + o.emsq * (-24.0 * x2 * x8 - 6.0 * x4 * x6);
			o.z21 = 6.0 * a2 * a5 + o.emsq * (24.0 * x1 * x5 - 6.0 * x3 * x7);
			o.z22 = 6.0 *  (a4 * a5 + a2 * a6) + o.emsq *
				(24.0 * (x2 * x5 + x1 * x6) - 6.0 * (x4 * x7 + x3 * x8));
			o.z23 = 6.0 * a4 * a6 + o.emsq * (24.0 * x2 * x6 - 6.0 * x4 * x8);
			o.z1 = o.z1 + o.z1 + betasq * o.z31;
			o.z2 = o.z2 + o.z2 + betasq * o.z32;
			o.z3 = o.z3 + o.z3 + betasq * o.z33;
			o.s3 = cc * xnoi;
			o.s2 = -0.5 * o.s3 / o.rtemsq;
			o.s4 = o.s3 * o.rtemsq;
			o.s1 = -15.0 * o.em * o.s4;
			o.s5 = x1 * x3 + x2 * x4;
			o.s6 = x2 * x3 + x1 * x4;
			o.s7 = x2 * x4 - x1 * x3;
			if (lsflg == 1)
			{
				o.ss1 = o.s1;
				o.ss2 = o.s2;
				o.ss3 = o.s3;
				o.ss4 = o.s4;
				o.ss5 = o.s5;
				o.ss6 = o.s6;
				o.ss7 = o.s7;
				o.sz1 = o.z1;
				o.sz2 = o.z2;
				o.sz3 = o.z3;
				o.sz11 = o.z11;
				o.sz12 = o.z12;
				o.sz13 = o.z13;
				o.sz21 = o.z21;
				o.sz22 = o.z22;
				o.sz23 = o.z23;
				o.sz31 = o.z31;
				o.sz32 = o.z32;
				o.sz33 = o.z33;
				zcosg = zcosgl;
				zsing = zsingl;
				zcosi = zcosil;
				zsini = zsinil;
				zcosh = zcoshl * o.cnodm + zsinhl * o.snodm;
				zsinh = o.snodm * zcoshl - o.cnodm * zsinhl;
				cc = c1l;
			}
		}
		o.zmol = fmod(4.7199672 + 0.22997150  * o.day - o.gam, twopi);
		o.zmos = fmod(6.2565837 + 0.017201977 * o.day, twopi);
		o.se2 = 2.0 * o.ss1 * o.ss6;
		o.se3 = 2.0 * o.ss1 * o.ss7;
		o.si2 = 2.0 * o.ss2 * o.sz12;
		o.si3 = 2.0 * o.ss2 * (o.sz13 - o.sz11);
		o.sl2 = -2.0 * o.ss3 * o.sz2;
		o.sl3 = -2.0 * o.ss3 * (o.sz3 - o.sz1);
		o.sl4 = -2.0 * o.ss3 * (-21.0 - 9.0 * o.emsq) * zes;
		o.sgh2 = 2.0 * o.ss4 * o.sz32;
		o.sgh3 = 2.0 * o.ss4 * (o.sz33 - o.sz31);
		o.sgh4 = -18.0 * o.ss4 * zes;
		o.sh2 = -2.0 * o.ss2 * o.sz22;
		o.sh3 = -2.0 * o.ss2 * (o.sz23 - o.sz21);
		o.ee2 = 2.0 * o.s1 * o.s6;
		o.e3 = 2.0 * o.s1 * o.s7;
		o.xi2 = 2.0 * o.s2 * o.z12;
		o.xi3 = 2.0 * o.s2 * (o.z13 - o.z11);
		o.xl2 = -2.0 * o.s3 * o.z2;
		o.xl3 = -2.0 * o.s3 * (o.z3 - o.z1);
		o.xl4 = -2.0 * o.s3 * (-21.0 - 9.0 * o.emsq) * zel;
		o.xgh2 = 2.0 * o.s4 * o.z32;
		o.xgh3 = 2.0 * o.s4 * (o.z33 - o.z31);
		o.xgh4 = -18.0 * o.s4 * zel;
		o.xh2 = -2.0 * o.s2 * o.z22;
		o.xh3 = -2.0 * o.s2 * (o.z23 - o.z21);
	
}

function dsinit(o, xke, cosim, emsq, argpo, s1, s2, s3, s4, s5, sinim, ss1, ss2, ss3, ss4, ss5, sz1, sz3, sz11, sz13, sz21, sz23, sz31, sz33, t, tc, gsto, mo, mdot, no, nodeo, nodedot, xpidot, z1, z3, z11, z13, z21, z23, z31, z33, ecco, eccsq) {
		const twopi = 2.0 * pi;
		let ainv2 = 0, aonv = 0.0, cosisq = 0, eoc = 0, f220 = 0, f221 = 0, f311 = 0, f321 = 0, f322 = 0, f330 = 0, f441 = 0, f442 = 0, f522 = 0, f523 = 0, f542 = 0, f543 = 0, g200 = 0, g201 = 0, g211 = 0, g300 = 0, g310 = 0, g322 = 0, g410 = 0, g422 = 0, g520 = 0, g521 = 0, g532 = 0, g533 = 0, ses = 0, sgs = 0, sghl = 0, sghs = 0, shs = 0, shll = 0, sis = 0, sini2 = 0, sls = 0, temp = 0, temp1 = 0, theta = 0, xno2 = 0, q22 = 0, q31 = 0, q33 = 0, root22 = 0, root44 = 0, root54 = 0, rptim = 0, root32 = 0, root52 = 0, x2o3 = 0, znl = 0, emo = 0, zns = 0, emsqo = 0;
		q22 = 1.7891679e-6;
		q31 = 2.1460748e-6;
		q33 = 2.2123015e-7;
		root22 = 1.7891679e-6;
		root44 = 7.3636953e-9;
		root54 = 2.1765803e-9;
		rptim = 4.37526908801129966e-3;
		root32 = 3.7393792e-7;
		root52 = 1.1428639e-7;
		x2o3 = 2.0 / 3.0;
		znl = 1.5835218e-4;
		zns = 1.19459e-5;
		o.irez = 0;
		if ((o.nm < 0.0052359877) && (o.nm > 0.0034906585))
			o.irez = 1;
		if ((o.nm >= 8.26e-3) && (o.nm <= 9.24e-3) && (o.em >= 0.5))
			o.irez = 2;
		ses = ss1 * zns * ss5;
		sis = ss2 * zns * (sz11 + sz13);
		sls = -zns * ss3 * (sz1 + sz3 - 14.0 - 6.0 * emsq);
		sghs = ss4 * zns * (sz31 + sz33 - 6.0);
		shs = -zns * ss2 * (sz21 + sz23);
		if ((o.inclm < 5.2359877e-2) || (o.inclm > pi - 5.2359877e-2))
			shs = 0.0;
		if (sinim != 0.0)
			shs = shs / sinim;
		sgs = sghs - cosim * shs;
		o.dedt = ses + s1 * znl * s5;
		o.didt = sis + s2 * znl * (z11 + z13);
		o.dmdt = sls - znl * s3 * (z1 + z3 - 14.0 - 6.0 * emsq);
		sghl = s4 * znl * (z31 + z33 - 6.0);
		shll = -znl * s2 * (z21 + z23);
		if ((o.inclm < 5.2359877e-2) || (o.inclm > pi - 5.2359877e-2))
			shll = 0.0;
		o.domdt = sgs + sghl;
		o.dnodt = shs;
		if (sinim != 0.0)
		{
			o.domdt = o.domdt - cosim / sinim * shll;
			o.dnodt = o.dnodt + shll / sinim;
		}
		o.dndt = 0.0;
		theta = fmod(gsto + tc * rptim, twopi);
		o.em = o.em + o.dedt * t;
		o.inclm = o.inclm + o.didt * t;
		o.argpm = o.argpm + o.domdt * t;
		o.nodem = o.nodem + o.dnodt * t;
		o.mm = o.mm + o.dmdt * t;
		if (o.irez != 0)
		{
			aonv = pow(o.nm / xke, x2o3);
			if (o.irez == 2)
			{
				cosisq = cosim * cosim;
				emo = o.em;
				o.em = ecco;
				emsqo = emsq;
				emsq = eccsq;
				eoc = o.em * emsq;
				g201 = -0.306 - (o.em - 0.64) * 0.440;
				if (o.em <= 0.65)
				{
					g211 = 3.616 - 13.2470 * o.em + 16.2900 * emsq;
					g310 = -19.302 + 117.3900 * o.em - 228.4190 * emsq + 156.5910 * eoc;
					g322 = -18.9068 + 109.7927 * o.em - 214.6334 * emsq + 146.5816 * eoc;
					g410 = -41.122 + 242.6940 * o.em - 471.0940 * emsq + 313.9530 * eoc;
					g422 = -146.407 + 841.8800 * o.em - 1629.014 * emsq + 1083.4350 * eoc;
					g520 = -532.114 + 3017.977 * o.em - 5740.032 * emsq + 3708.2760 * eoc;
				}
				else
				{
					g211 = -72.099 + 331.819 * o.em - 508.738 * emsq + 266.724 * eoc;
					g310 = -346.844 + 1582.851 * o.em - 2415.925 * emsq + 1246.113 * eoc;
					g322 = -342.585 + 1554.908 * o.em - 2366.899 * emsq + 1215.972 * eoc;
					g410 = -1052.797 + 4758.686 * o.em - 7193.992 * emsq + 3651.957 * eoc;
					g422 = -3581.690 + 16178.110 * o.em - 24462.770 * emsq + 12422.520 * eoc;
					if (o.em > 0.715)
						g520 = -5149.66 + 29936.92 * o.em - 54087.36 * emsq + 31324.56 * eoc;
					else
						g520 = 1464.74 - 4664.75 * o.em + 3763.64 * emsq;
				}
				if (o.em < 0.7)
				{
					g533 = -919.22770 + 4988.6100 * o.em - 9064.7700 * emsq + 5542.21  * eoc;
					g521 = -822.71072 + 4568.6173 * o.em - 8491.4146 * emsq + 5337.524 * eoc;
					g532 = -853.66600 + 4690.2500 * o.em - 8624.7700 * emsq + 5341.4  * eoc;
				}
				else
				{
					g533 = -37995.780 + 161616.52 * o.em - 229838.20 * emsq + 109377.94 * eoc;
					g521 = -51752.104 + 218913.95 * o.em - 309468.16 * emsq + 146349.42 * eoc;
					g532 = -40023.880 + 170470.89 * o.em - 242699.48 * emsq + 115605.82 * eoc;
				}
				sini2 = sinim * sinim;
				f220 = 0.75 * (1.0 + 2.0 * cosim + cosisq);
				f221 = 1.5 * sini2;
				f321 = 1.875 * sinim  *  (1.0 - 2.0 * cosim - 3.0 * cosisq);
				f322 = -1.875 * sinim  *  (1.0 + 2.0 * cosim - 3.0 * cosisq);
				f441 = 35.0 * sini2 * f220;
				f442 = 39.3750 * sini2 * sini2;
				f522 = 9.84375 * sinim * (sini2 * (1.0 - 2.0 * cosim - 5.0 * cosisq) +
					0.33333333 * (-2.0 + 4.0 * cosim + 6.0 * cosisq));
				f523 = sinim * (4.92187512 * sini2 * (-2.0 - 4.0 * cosim +
					10.0 * cosisq) + 6.56250012 * (1.0 + 2.0 * cosim - 3.0 * cosisq));
				f542 = 29.53125 * sinim * (2.0 - 8.0 * cosim + cosisq *
					(-12.0 + 8.0 * cosim + 10.0 * cosisq));
				f543 = 29.53125 * sinim * (-2.0 - 8.0 * cosim + cosisq *
					(12.0 + 8.0 * cosim - 10.0 * cosisq));
				xno2 = o.nm * o.nm;
				ainv2 = aonv * aonv;
				temp1 = 3.0 * xno2 * ainv2;
				temp = temp1 * root22;
				o.d2201 = temp * f220 * g201;
				o.d2211 = temp * f221 * g211;
				temp1 = temp1 * aonv;
				temp = temp1 * root32;
				o.d3210 = temp * f321 * g310;
				o.d3222 = temp * f322 * g322;
				temp1 = temp1 * aonv;
				temp = 2.0 * temp1 * root44;
				o.d4410 = temp * f441 * g410;
				o.d4422 = temp * f442 * g422;
				temp1 = temp1 * aonv;
				temp = temp1 * root52;
				o.d5220 = temp * f522 * g520;
				o.d5232 = temp * f523 * g532;
				temp = 2.0 * temp1 * root54;
				o.d5421 = temp * f542 * g521;
				o.d5433 = temp * f543 * g533;
				o.xlamo = fmod(mo + nodeo + nodeo - theta - theta, twopi);
				o.xfact = mdot + o.dmdt + 2.0 * (nodedot + o.dnodt - rptim) - no;
				o.em = emo;
				emsq = emsqo;
			}
			if (o.irez == 1)
			{
				g200 = 1.0 + emsq * (-2.5 + 0.8125 * emsq);
				g310 = 1.0 + 2.0 * emsq;
				g300 = 1.0 + emsq * (-6.0 + 6.60937 * emsq);
				f220 = 0.75 * (1.0 + cosim) * (1.0 + cosim);
				f311 = 0.9375 * sinim * sinim * (1.0 + 3.0 * cosim) - 0.75 * (1.0 + cosim);
				f330 = 1.0 + cosim;
				f330 = 1.875 * f330 * f330 * f330;
				o.del1 = 3.0 * o.nm * o.nm * aonv * aonv;
				o.del2 = 2.0 * o.del1 * f220 * g200 * q22;
				o.del3 = 3.0 * o.del1 * f330 * g300 * q33 * aonv;
				o.del1 = o.del1 * f311 * g310 * q31 * aonv;
				o.xlamo = fmod(mo + nodeo + argpo - theta, twopi);
				o.xfact = mdot + xpidot - rptim + o.dmdt + o.domdt + o.dnodt - no;
			}
			o.xli = o.xlamo;
			o.xni = no;
			o.atime = 0.0;
			o.nm = no + o.dndt;
		}
	
}

function dspace(o, irez, d2201, d2211, d3210, d3222, d4410, d4422, d5220, d5232, d5421, d5433, dedt, del1, del2, del3, didt, dmdt, dnodt, domdt, argpo, argpdot, t, tc, gsto, xfact, xlamo, no) {
		const twopi = 2.0 * pi;
		let iretn = 0, iret = 0;
		let delt = 0, ft = 0, theta = 0, x2li = 0, x2omi = 0, xl = 0, xldot = 0, xnddt = 0, xndt = 0, xomi = 0, g22 = 0, g32 = 0, g44 = 0, g52 = 0, g54 = 0, fasx2 = 0, fasx4 = 0, fasx6 = 0, rptim = 0, step2 = 0, stepn = 0, stepp = 0;
		fasx2 = 0.13130908;
		fasx4 = 2.8843198;
		fasx6 = 0.37448087;
		g22 = 5.7686396;
		g32 = 0.95240898;
		g44 = 1.8014998;
		g52 = 1.0508330;
		g54 = 4.4108898;
		rptim = 4.37526908801129966e-3;
		stepp = 720.0;
		stepn = -720.0;
		step2 = 259200.0;
		o.dndt = 0.0;
		theta = fmod(gsto + tc * rptim, twopi);
		o.em = o.em + dedt * t;
		o.inclm = o.inclm + didt * t;
		o.argpm = o.argpm + domdt * t;
		o.nodem = o.nodem + dnodt * t;
		o.mm = o.mm + dmdt * t;
		ft = 0.0;
		if (irez != 0)
		{
			if ((o.atime == 0.0) || (t * o.atime <= 0.0) || (fabs(t) < fabs(o.atime)))
			{
				o.atime = 0.0;
				o.xni = no;
				o.xli = xlamo;
			}
			if (t > 0.0)
				delt = stepp;
			else
				delt = stepn;
			iretn = 381;
			iret = 0;
			while (iretn == 381)
			{
				if (irez != 2)
				{
					xndt = del1 * sin(o.xli - fasx2) + del2 * sin(2.0 * (o.xli - fasx4)) +
						del3 * sin(3.0 * (o.xli - fasx6));
					xldot = o.xni + xfact;
					xnddt = del1 * cos(o.xli - fasx2) +
						2.0 * del2 * cos(2.0 * (o.xli - fasx4)) +
						3.0 * del3 * cos(3.0 * (o.xli - fasx6));
					xnddt = xnddt * xldot;
				}
				else
				{
					xomi = argpo + argpdot * o.atime;
					x2omi = xomi + xomi;
					x2li = o.xli + o.xli;
					xndt = d2201 * sin(x2omi + o.xli - g22) + d2211 * sin(o.xli - g22) +
						d3210 * sin(xomi + o.xli - g32) + d3222 * sin(-xomi + o.xli - g32) +
						d4410 * sin(x2omi + x2li - g44) + d4422 * sin(x2li - g44) +
						d5220 * sin(xomi + o.xli - g52) + d5232 * sin(-xomi + o.xli - g52) +
						d5421 * sin(xomi + x2li - g54) + d5433 * sin(-xomi + x2li - g54);
					xldot = o.xni + xfact;
					xnddt = d2201 * cos(x2omi + o.xli - g22) + d2211 * cos(o.xli - g22) +
						d3210 * cos(xomi + o.xli - g32) + d3222 * cos(-xomi + o.xli - g32) +
						d5220 * cos(xomi + o.xli - g52) + d5232 * cos(-xomi + o.xli - g52) +
						2.0 * (d4410 * cos(x2omi + x2li - g44) +
						d4422 * cos(x2li - g44) + d5421 * cos(xomi + x2li - g54) +
						d5433 * cos(-xomi + x2li - g54));
					xnddt = xnddt * xldot;
				}
				if (fabs(t - o.atime) >= stepp)
				{
					iret = 0;
					iretn = 381;
				}
				else
				{
					ft = t - o.atime;
					iretn = 0;
				}
				if (iretn == 381)
				{
					o.xli = o.xli + xldot * delt + xndt * step2;
					o.xni = o.xni + xndt * delt + xnddt * step2;
					o.atime = o.atime + delt;
				}
			}
			o.nm = o.xni + xndt * ft + xnddt * ft * ft * 0.5;
			xl = o.xli + xldot * ft + xndt * ft * ft * 0.5;
			if (irez != 1)
			{
				o.mm = xl - 2.0 * o.nodem + 2.0 * theta;
				o.dndt = o.nm - no;
			}
			else
			{
				o.mm = xl - o.nodem - o.argpm + theta;
				o.dndt = o.nm - no;
			}
			o.nm = no + o.dndt;
		}
	
}

function initl(o, xke, j2, ecco, epoch, inclo, no_kozai, opsmode) {
		let ak = 0, d1 = 0, del = 0, adel = 0, po = 0, x2o3 = 0;
		let ds70 = 0;
		let ts70 = 0, tfrac = 0, c1 = 0, thgr70 = 0, fk5r = 0, c1p2p = 0;
		const twopi = 2.0 * pi;
		x2o3 = 2.0 / 3.0;
		o.eccsq = ecco * ecco;
		o.omeosq = 1.0 - o.eccsq;
		o.rteosq = sqrt(o.omeosq);
		o.cosio = cos(inclo);
		o.cosio2 = o.cosio * o.cosio;
		ak = pow(xke / no_kozai, x2o3);
		d1 = 0.75 * j2 * (3.0 * o.cosio2 - 1.0) / (o.rteosq * o.omeosq);
		del = d1 / (ak * ak);
		adel = ak * (1.0 - del * del - del *
			(1.0 / 3.0 + 134.0 * del * del / 81.0));
		del = d1 / (adel * adel);
		o.no_unkozai = no_kozai / (1.0 + del);
		o.ao = pow(xke / (o.no_unkozai), x2o3);
		o.sinio = sin(inclo);
		po = o.ao * o.omeosq;
		o.con42 = 1.0 - 5.0 * o.cosio2;
		o.con41 = -o.con42 - o.cosio2 - o.cosio2;
		o.ainv = 1.0 / o.ao;
		o.posq = po * po;
		o.rp = o.ao * (1.0 - ecco);
		o.method = 'n';
		ts70 = epoch - 7305.0;
		ds70 = floor(ts70 + 1.0e-8);
		tfrac = ts70 - ds70;
		c1 = 1.72027916940703639e-2;
		thgr70 = 1.7321343856509374;
		fk5r = 5.07551419432269442e-15;
		c1p2p = c1 + twopi;
		let gsto1 = fmod(thgr70 + c1*ds70 + c1p2p*tfrac + ts70*ts70*fk5r, twopi);
		if (gsto1 < 0.0)
			gsto1 = gsto1 + twopi;
		o.gsto = gstime_SGP4(epoch + 2433281.5);
	
}

export function sgp4init(whichconst, opsmode, satn, epoch, xbstar, xndot, xnddot, xecco, xargpo, xinclo, xmo, xno_kozai, xnodeo, satrec) {
		let ao = 0, ainv = 0, con42 = 0, cosio = 0, sinio = 0, cosio2 = 0, eccsq = 0, omeosq = 0, posq = 0, rp = 0, rteosq = 0, cnodm = 0, snodm = 0, cosim = 0, sinim = 0, cosomm = 0, sinomm = 0, cc1sq = 0, cc2 = 0, cc3 = 0, coef = 0, coef1 = 0, cosio4 = 0, day = 0, dndt = 0, em = 0, emsq = 0, eeta = 0, etasq = 0, gam = 0, argpm = 0, nodem = 0, inclm = 0, mm = 0, nm = 0, perige = 0, pinvsq = 0, psisq = 0, qzms24 = 0, rtemsq = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0, s6 = 0, s7 = 0, sfour = 0, ss1 = 0, ss2 = 0, ss3 = 0, ss4 = 0, ss5 = 0, ss6 = 0, ss7 = 0, sz1 = 0, sz2 = 0, sz3 = 0, sz11 = 0, sz12 = 0, sz13 = 0, sz21 = 0, sz22 = 0, sz23 = 0, sz31 = 0, sz32 = 0, sz33 = 0, tc = 0, temp = 0, temp1 = 0, temp2 = 0, temp3 = 0, tsi = 0, xpidot = 0, xhdot1 = 0, z1 = 0, z2 = 0, z3 = 0, z11 = 0, z12 = 0, z13 = 0, z21 = 0, z22 = 0, z23 = 0, z31 = 0, z32 = 0, z33 = 0, qzms2t = 0, ss = 0, x2o3 = 0, r = new Array(3).fill(0), v = new Array(3).fill(0), delmotemp = 0, qzms2ttemp = 0, qzms24temp = 0;
		const temp4 = 1.5e-12;
		satrec.isimp = 0;   satrec.method = 'n'; satrec.aycof = 0.0;
		satrec.con41 = 0.0; satrec.cc1 = 0.0; satrec.cc4 = 0.0;
		satrec.cc5 = 0.0; satrec.d2 = 0.0; satrec.d3 = 0.0;
		satrec.d4 = 0.0; satrec.delmo = 0.0; satrec.eta = 0.0;
		satrec.argpdot = 0.0; satrec.omgcof = 0.0; satrec.sinmao = 0.0;
		satrec.t = 0.0; satrec.t2cof = 0.0; satrec.t3cof = 0.0;
		satrec.t4cof = 0.0; satrec.t5cof = 0.0; satrec.x1mth2 = 0.0;
		satrec.x7thm1 = 0.0; satrec.mdot = 0.0; satrec.nodedot = 0.0;
		satrec.xlcof = 0.0; satrec.xmcof = 0.0; satrec.nodecf = 0.0;
		satrec.irez = 0;   satrec.d2201 = 0.0; satrec.d2211 = 0.0;
		satrec.d3210 = 0.0; satrec.d3222 = 0.0; satrec.d4410 = 0.0;
		satrec.d4422 = 0.0; satrec.d5220 = 0.0; satrec.d5232 = 0.0;
		satrec.d5421 = 0.0; satrec.d5433 = 0.0; satrec.dedt = 0.0;
		satrec.del1 = 0.0; satrec.del2 = 0.0; satrec.del3 = 0.0;
		satrec.didt = 0.0; satrec.dmdt = 0.0; satrec.dnodt = 0.0;
		satrec.domdt = 0.0; satrec.e3 = 0.0; satrec.ee2 = 0.0;
		satrec.peo = 0.0; satrec.pgho = 0.0; satrec.pho = 0.0;
		satrec.pinco = 0.0; satrec.plo = 0.0; satrec.se2 = 0.0;
		satrec.se3 = 0.0; satrec.sgh2 = 0.0; satrec.sgh3 = 0.0;
		satrec.sgh4 = 0.0; satrec.sh2 = 0.0; satrec.sh3 = 0.0;
		satrec.si2 = 0.0; satrec.si3 = 0.0; satrec.sl2 = 0.0;
		satrec.sl3 = 0.0; satrec.sl4 = 0.0; satrec.gsto = 0.0;
		satrec.xfact = 0.0; satrec.xgh2 = 0.0; satrec.xgh3 = 0.0;
		satrec.xgh4 = 0.0; satrec.xh2 = 0.0; satrec.xh3 = 0.0;
		satrec.xi2 = 0.0; satrec.xi3 = 0.0; satrec.xl2 = 0.0;
		satrec.xl3 = 0.0; satrec.xl4 = 0.0; satrec.xlamo = 0.0;
		satrec.zmol = 0.0; satrec.zmos = 0.0; satrec.atime = 0.0;
		satrec.xli = 0.0; satrec.xni = 0.0;
		{ const g_ = getgravconst(whichconst); satrec.tumin = g_.tumin; satrec.mus = g_.mus; satrec.radiusearthkm = g_.radiusearthkm; satrec.xke = g_.xke; satrec.j2 = g_.j2; satrec.j3 = g_.j3; satrec.j4 = g_.j4; satrec.j3oj2 = g_.j3oj2; }
		satrec.error = 0;
		satrec.operationmode = opsmode;
		satrec.bstar = xbstar;
		satrec.ndot = xndot;
		satrec.nddot = xnddot;
		satrec.ecco = xecco;
		satrec.argpo = xargpo;
		satrec.inclo = xinclo;
		satrec.mo = xmo;
		satrec.no_kozai = xno_kozai;
		satrec.nodeo = xnodeo;
		satrec.am = satrec.em = satrec.im = satrec.Om = satrec.mm = satrec.nm = 0.0;
		ss = 78.0 / satrec.radiusearthkm + 1.0;
		qzms2ttemp = (120.0 - 78.0) / satrec.radiusearthkm;
		qzms2t = qzms2ttemp * qzms2ttemp * qzms2ttemp * qzms2ttemp;
		x2o3 = 2.0 / 3.0;
		satrec.init = 'y';
		satrec.t = 0.0;
		{ const o_ = { method: satrec.method, ainv: ainv, ao: ao, con41: satrec.con41, con42: con42, cosio: cosio, cosio2: cosio2, eccsq: eccsq, omeosq: omeosq, posq: posq, rp: rp, rteosq: rteosq, sinio: sinio, gsto: satrec.gsto, no_unkozai: satrec.no_unkozai }; initl(o_, satrec.xke, satrec.j2, satrec.ecco, epoch, satrec.inclo, satrec.no_kozai, satrec.operationmode); satrec.method = o_.method; ainv = o_.ainv; ao = o_.ao; satrec.con41 = o_.con41; con42 = o_.con42; cosio = o_.cosio; cosio2 = o_.cosio2; eccsq = o_.eccsq; omeosq = o_.omeosq; posq = o_.posq; rp = o_.rp; rteosq = o_.rteosq; sinio = o_.sinio; satrec.gsto = o_.gsto; satrec.no_unkozai = o_.no_unkozai; }
		satrec.a = pow(satrec.no_unkozai * satrec.tumin, (-2.0 / 3.0));
		satrec.alta = satrec.a * (1.0 + satrec.ecco) - 1.0;
		satrec.altp = satrec.a * (1.0 - satrec.ecco) - 1.0;
		satrec.error = 0;
		if ((omeosq >= 0.0) || (satrec.no_unkozai >= 0.0))
		{
			satrec.isimp = 0;
			if (rp < (220.0 / satrec.radiusearthkm + 1.0))
				satrec.isimp = 1;
			sfour = ss;
			qzms24 = qzms2t;
			perige = (rp - 1.0) * satrec.radiusearthkm;
			if (perige < 156.0)
			{
				sfour = perige - 78.0;
				if (perige < 98.0)
					sfour = 20.0;
				qzms24temp = (120.0 - sfour) / satrec.radiusearthkm;
				qzms24 = qzms24temp * qzms24temp * qzms24temp * qzms24temp;
				sfour = sfour / satrec.radiusearthkm + 1.0;
			}
			pinvsq = 1.0 / posq;
			tsi = 1.0 / (ao - sfour);
			satrec.eta = ao * satrec.ecco * tsi;
			etasq = satrec.eta * satrec.eta;
			eeta = satrec.ecco * satrec.eta;
			psisq = fabs(1.0 - etasq);
			coef = qzms24 * pow(tsi, 4.0);
			coef1 = coef / pow(psisq, 3.5);
			cc2 = coef1 * satrec.no_unkozai * (ao * (1.0 + 1.5 * etasq + eeta *
				(4.0 + etasq)) + 0.375 * satrec.j2 * tsi / psisq * satrec.con41 *
				(8.0 + 3.0 * etasq * (8.0 + etasq)));
			satrec.cc1 = satrec.bstar * cc2;
			cc3 = 0.0;
			if (satrec.ecco > 1.0e-4)
				cc3 = -2.0 * coef * tsi * satrec.j3oj2 * satrec.no_unkozai * sinio / satrec.ecco;
			satrec.x1mth2 = 1.0 - cosio2;
			satrec.cc4 = 2.0* satrec.no_unkozai * coef1 * ao * omeosq *
				(satrec.eta * (2.0 + 0.5 * etasq) + satrec.ecco *
				(0.5 + 2.0 * etasq) - satrec.j2 * tsi / (ao * psisq) *
				(-3.0 * satrec.con41 * (1.0 - 2.0 * eeta + etasq *
				(1.5 - 0.5 * eeta)) + 0.75 * satrec.x1mth2 *
				(2.0 * etasq - eeta * (1.0 + etasq)) * cos(2.0 * satrec.argpo)));
			satrec.cc5 = 2.0 * coef1 * ao * omeosq * (1.0 + 2.75 *
				(etasq + eeta) + eeta * etasq);
			cosio4 = cosio2 * cosio2;
			temp1 = 1.5 * satrec.j2 * pinvsq * satrec.no_unkozai;
			temp2 = 0.5 * temp1 * satrec.j2 * pinvsq;
			temp3 = -0.46875 * satrec.j4 * pinvsq * pinvsq * satrec.no_unkozai;
			satrec.mdot = satrec.no_unkozai + 0.5 * temp1 * rteosq * satrec.con41 + 0.0625 *
				temp2 * rteosq * (13.0 - 78.0 * cosio2 + 137.0 * cosio4);
			satrec.argpdot = -0.5 * temp1 * con42 + 0.0625 * temp2 *
				(7.0 - 114.0 * cosio2 + 395.0 * cosio4) +
				temp3 * (3.0 - 36.0 * cosio2 + 49.0 * cosio4);
			xhdot1 = -temp1 * cosio;
			satrec.nodedot = xhdot1 + (0.5 * temp2 * (4.0 - 19.0 * cosio2) +
				2.0 * temp3 * (3.0 - 7.0 * cosio2)) * cosio;
			xpidot = satrec.argpdot + satrec.nodedot;
			satrec.omgcof = satrec.bstar * cc3 * cos(satrec.argpo);
			satrec.xmcof = 0.0;
			if (satrec.ecco > 1.0e-4)
				satrec.xmcof = -x2o3 * coef * satrec.bstar / eeta;
			satrec.nodecf = 3.5 * omeosq * xhdot1 * satrec.cc1;
			satrec.t2cof = 1.5 * satrec.cc1;
			if (fabs(cosio + 1.0) > 1.5e-12)
				satrec.xlcof = -0.25 * satrec.j3oj2 * sinio * (3.0 + 5.0 * cosio) / (1.0 + cosio);
			else
				satrec.xlcof = -0.25 * satrec.j3oj2 * sinio * (3.0 + 5.0 * cosio) / temp4;
			satrec.aycof = -0.5 * satrec.j3oj2 * sinio;
			delmotemp = 1.0 + satrec.eta * cos(satrec.mo);
			satrec.delmo = delmotemp * delmotemp * delmotemp;
			satrec.sinmao = sin(satrec.mo);
			satrec.x7thm1 = 7.0 * cosio2 - 1.0;
			if ((2 * pi / satrec.no_unkozai) >= 225.0)
			{
				satrec.method = 'd';
				satrec.isimp = 1;
				tc = 0.0;
				inclm = satrec.inclo;
				{ const o_ = { snodm: snodm, cnodm: cnodm, sinim: sinim, cosim: cosim, sinomm: sinomm, cosomm: cosomm, day: day, e3: satrec.e3, ee2: satrec.ee2, em: em, emsq: emsq, gam: gam, peo: satrec.peo, pgho: satrec.pgho, pho: satrec.pho, pinco: satrec.pinco, plo: satrec.plo, rtemsq: rtemsq, se2: satrec.se2, se3: satrec.se3, sgh2: satrec.sgh2, sgh3: satrec.sgh3, sgh4: satrec.sgh4, sh2: satrec.sh2, sh3: satrec.sh3, si2: satrec.si2, si3: satrec.si3, sl2: satrec.sl2, sl3: satrec.sl3, sl4: satrec.sl4, s1: s1, s2: s2, s3: s3, s4: s4, s5: s5, s6: s6, s7: s7, ss1: ss1, ss2: ss2, ss3: ss3, ss4: ss4, ss5: ss5, ss6: ss6, ss7: ss7, sz1: sz1, sz2: sz2, sz3: sz3, sz11: sz11, sz12: sz12, sz13: sz13, sz21: sz21, sz22: sz22, sz23: sz23, sz31: sz31, sz32: sz32, sz33: sz33, xgh2: satrec.xgh2, xgh3: satrec.xgh3, xgh4: satrec.xgh4, xh2: satrec.xh2, xh3: satrec.xh3, xi2: satrec.xi2, xi3: satrec.xi3, xl2: satrec.xl2, xl3: satrec.xl3, xl4: satrec.xl4, nm: nm, z1: z1, z2: z2, z3: z3, z11: z11, z12: z12, z13: z13, z21: z21, z22: z22, z23: z23, z31: z31, z32: z32, z33: z33, zmol: satrec.zmol, zmos: satrec.zmos }; dscom(o_, epoch, satrec.ecco, satrec.argpo, tc, satrec.inclo, satrec.nodeo, satrec.no_unkozai); snodm = o_.snodm; cnodm = o_.cnodm; sinim = o_.sinim; cosim = o_.cosim; sinomm = o_.sinomm; cosomm = o_.cosomm; day = o_.day; satrec.e3 = o_.e3; satrec.ee2 = o_.ee2; em = o_.em; emsq = o_.emsq; gam = o_.gam; satrec.peo = o_.peo; satrec.pgho = o_.pgho; satrec.pho = o_.pho; satrec.pinco = o_.pinco; satrec.plo = o_.plo; rtemsq = o_.rtemsq; satrec.se2 = o_.se2; satrec.se3 = o_.se3; satrec.sgh2 = o_.sgh2; satrec.sgh3 = o_.sgh3; satrec.sgh4 = o_.sgh4; satrec.sh2 = o_.sh2; satrec.sh3 = o_.sh3; satrec.si2 = o_.si2; satrec.si3 = o_.si3; satrec.sl2 = o_.sl2; satrec.sl3 = o_.sl3; satrec.sl4 = o_.sl4; s1 = o_.s1; s2 = o_.s2; s3 = o_.s3; s4 = o_.s4; s5 = o_.s5; s6 = o_.s6; s7 = o_.s7; ss1 = o_.ss1; ss2 = o_.ss2; ss3 = o_.ss3; ss4 = o_.ss4; ss5 = o_.ss5; ss6 = o_.ss6; ss7 = o_.ss7; sz1 = o_.sz1; sz2 = o_.sz2; sz3 = o_.sz3; sz11 = o_.sz11; sz12 = o_.sz12; sz13 = o_.sz13; sz21 = o_.sz21; sz22 = o_.sz22; sz23 = o_.sz23; sz31 = o_.sz31; sz32 = o_.sz32; sz33 = o_.sz33; satrec.xgh2 = o_.xgh2; satrec.xgh3 = o_.xgh3; satrec.xgh4 = o_.xgh4; satrec.xh2 = o_.xh2; satrec.xh3 = o_.xh3; satrec.xi2 = o_.xi2; satrec.xi3 = o_.xi3; satrec.xl2 = o_.xl2; satrec.xl3 = o_.xl3; satrec.xl4 = o_.xl4; nm = o_.nm; z1 = o_.z1; z2 = o_.z2; z3 = o_.z3; z11 = o_.z11; z12 = o_.z12; z13 = o_.z13; z21 = o_.z21; z22 = o_.z22; z23 = o_.z23; z31 = o_.z31; z32 = o_.z32; z33 = o_.z33; satrec.zmol = o_.zmol; satrec.zmos = o_.zmos; }
				{ const o_ = { ep: satrec.ecco, inclp: satrec.inclo, nodep: satrec.nodeo, argpp: satrec.argpo, mp: satrec.mo }; dpper(o_, satrec.e3, satrec.ee2, satrec.peo, satrec.pgho, satrec.pho, satrec.pinco, satrec.plo, satrec.se2, satrec.se3, satrec.sgh2, satrec.sgh3, satrec.sgh4, satrec.sh2, satrec.sh3, satrec.si2, satrec.si3, satrec.sl2, satrec.sl3, satrec.sl4, satrec.t, satrec.xgh2, satrec.xgh3, satrec.xgh4, satrec.xh2, satrec.xh3, satrec.xi2, satrec.xi3, satrec.xl2, satrec.xl3, satrec.xl4, satrec.zmol, satrec.zmos, inclm, satrec.init, satrec.operationmode); satrec.ecco = o_.ep; satrec.inclo = o_.inclp; satrec.nodeo = o_.nodep; satrec.argpo = o_.argpp; satrec.mo = o_.mp; }
				argpm = 0.0;
				nodem = 0.0;
				mm = 0.0;
				{ const o_ = { em: em, argpm: argpm, inclm: inclm, mm: mm, nm: nm, nodem: nodem, irez: satrec.irez, atime: satrec.atime, d2201: satrec.d2201, d2211: satrec.d2211, d3210: satrec.d3210, d3222: satrec.d3222, d4410: satrec.d4410, d4422: satrec.d4422, d5220: satrec.d5220, d5232: satrec.d5232, d5421: satrec.d5421, d5433: satrec.d5433, dedt: satrec.dedt, didt: satrec.didt, dmdt: satrec.dmdt, dndt: dndt, dnodt: satrec.dnodt, domdt: satrec.domdt, del1: satrec.del1, del2: satrec.del2, del3: satrec.del3, xfact: satrec.xfact, xlamo: satrec.xlamo, xli: satrec.xli, xni: satrec.xni }; dsinit(o_, satrec.xke, cosim, emsq, satrec.argpo, s1, s2, s3, s4, s5, sinim, ss1, ss2, ss3, ss4, ss5, sz1, sz3, sz11, sz13, sz21, sz23, sz31, sz33, satrec.t, tc, satrec.gsto, satrec.mo, satrec.mdot, satrec.no_unkozai, satrec.nodeo, satrec.nodedot, xpidot, z1, z3, z11, z13, z21, z23, z31, z33, satrec.ecco, eccsq); em = o_.em; argpm = o_.argpm; inclm = o_.inclm; mm = o_.mm; nm = o_.nm; nodem = o_.nodem; satrec.irez = o_.irez; satrec.atime = o_.atime; satrec.d2201 = o_.d2201; satrec.d2211 = o_.d2211; satrec.d3210 = o_.d3210; satrec.d3222 = o_.d3222; satrec.d4410 = o_.d4410; satrec.d4422 = o_.d4422; satrec.d5220 = o_.d5220; satrec.d5232 = o_.d5232; satrec.d5421 = o_.d5421; satrec.d5433 = o_.d5433; satrec.dedt = o_.dedt; satrec.didt = o_.didt; satrec.dmdt = o_.dmdt; dndt = o_.dndt; satrec.dnodt = o_.dnodt; satrec.domdt = o_.domdt; satrec.del1 = o_.del1; satrec.del2 = o_.del2; satrec.del3 = o_.del3; satrec.xfact = o_.xfact; satrec.xlamo = o_.xlamo; satrec.xli = o_.xli; satrec.xni = o_.xni; }
			}
			if (satrec.isimp != 1)
			{
				cc1sq = satrec.cc1 * satrec.cc1;
				satrec.d2 = 4.0 * ao * tsi * cc1sq;
				temp = satrec.d2 * tsi * satrec.cc1 / 3.0;
				satrec.d3 = (17.0 * ao + sfour) * temp;
				satrec.d4 = 0.5 * temp * ao * tsi * (221.0 * ao + 31.0 * sfour) *
					satrec.cc1;
				satrec.t3cof = satrec.d2 + 2.0 * cc1sq;
				satrec.t4cof = 0.25 * (3.0 * satrec.d3 + satrec.cc1 *
					(12.0 * satrec.d2 + 10.0 * cc1sq));
				satrec.t5cof = 0.2 * (3.0 * satrec.d4 +
					12.0 * satrec.cc1 * satrec.d3 +
					6.0 * satrec.d2 * satrec.d2 +
					15.0 * cc1sq * (2.0 * satrec.d2 + cc1sq));
			}
		}
		sgp4(satrec, 0.0, r, v);
		satrec.init = 'n';
		return true;
	
}

export function sgp4(satrec, tsince, r, v) {
		let am = 0, axnl = 0, aynl = 0, betal = 0, cosim = 0, cnod = 0, cos2u = 0, coseo1 = 0, cosi = 0, cosip = 0, cosisq = 0, cossu = 0, cosu = 0, delm = 0, delomg = 0, em = 0, emsq = 0, ecose = 0, el2 = 0, eo1 = 0, ep = 0, esine = 0, argpm = 0, argpp = 0, argpdf = 0, pl = 0, mrt = 0.0, mvt = 0, rdotl = 0, rl = 0, rvdot = 0, rvdotl = 0, sinim = 0, sin2u = 0, sineo1 = 0, sini = 0, sinip = 0, sinsu = 0, sinu = 0, snod = 0, su = 0, t2 = 0, t3 = 0, t4 = 0, tem5 = 0, temp = 0, temp1 = 0, temp2 = 0, tempa = 0, tempe = 0, templ = 0, u = 0, ux = 0, uy = 0, uz = 0, vx = 0, vy = 0, vz = 0, inclm = 0, mm = 0, nm = 0, nodem = 0, xinc = 0, xincp = 0, xl = 0, xlm = 0, mp = 0, xmdf = 0, xmx = 0, xmy = 0, nodedf = 0, xnode = 0, nodep = 0, tc = 0, dndt = 0, twopi = 0, x2o3 = 0, vkmpersec = 0, delmtemp = 0;
		let ktr = 0;
		const temp4 = 1.5e-12;
		twopi = 2.0 * pi;
		x2o3 = 2.0 / 3.0;
		vkmpersec = satrec.radiusearthkm * satrec.xke / 60.0;
		satrec.t = tsince;
		satrec.error = 0;
		xmdf = satrec.mo + satrec.mdot * satrec.t;
		argpdf = satrec.argpo + satrec.argpdot * satrec.t;
		nodedf = satrec.nodeo + satrec.nodedot * satrec.t;
		argpm = argpdf;
		mm = xmdf;
		t2 = satrec.t * satrec.t;
		nodem = nodedf + satrec.nodecf * t2;
		tempa = 1.0 - satrec.cc1 * satrec.t;
		tempe = satrec.bstar * satrec.cc4 * satrec.t;
		templ = satrec.t2cof * t2;
		if (satrec.isimp != 1)
		{
			delomg = satrec.omgcof * satrec.t;
			delmtemp = 1.0 + satrec.eta * cos(xmdf);
			delm = satrec.xmcof *
				(delmtemp * delmtemp * delmtemp -
				satrec.delmo);
			temp = delomg + delm;
			mm = xmdf + temp;
			argpm = argpdf - temp;
			t3 = t2 * satrec.t;
			t4 = t3 * satrec.t;
			tempa = tempa - satrec.d2 * t2 - satrec.d3 * t3 -
				satrec.d4 * t4;
			tempe = tempe + satrec.bstar * satrec.cc5 * (sin(mm) -
				satrec.sinmao);
			templ = templ + satrec.t3cof * t3 + t4 * (satrec.t4cof +
				satrec.t * satrec.t5cof);
		}
		nm = satrec.no_unkozai;
		em = satrec.ecco;
		inclm = satrec.inclo;
		if (satrec.method == 'd')
		{
			tc = satrec.t;
			{ const o_ = { atime: satrec.atime, em: em, argpm: argpm, inclm: inclm, xli: satrec.xli, mm: mm, xni: satrec.xni, nodem: nodem, dndt: dndt, nm: nm }; dspace(o_, satrec.irez, satrec.d2201, satrec.d2211, satrec.d3210, satrec.d3222, satrec.d4410, satrec.d4422, satrec.d5220, satrec.d5232, satrec.d5421, satrec.d5433, satrec.dedt, satrec.del1, satrec.del2, satrec.del3, satrec.didt, satrec.dmdt, satrec.dnodt, satrec.domdt, satrec.argpo, satrec.argpdot, satrec.t, tc, satrec.gsto, satrec.xfact, satrec.xlamo, satrec.no_unkozai); satrec.atime = o_.atime; em = o_.em; argpm = o_.argpm; inclm = o_.inclm; satrec.xli = o_.xli; mm = o_.mm; satrec.xni = o_.xni; nodem = o_.nodem; dndt = o_.dndt; nm = o_.nm; }
		}
		if (nm <= 0.0)
		{
			satrec.error = 2;
			return false;
		}
		am = pow((satrec.xke / nm), x2o3) * tempa * tempa;
		nm = satrec.xke / pow(am, 1.5);
		em = em - tempe;
		if ((em >= 1.0) || (em < -0.001))
		{
			satrec.error = 1;
			return false;
		}
		if (em < 1.0e-6)
			em = 1.0e-6;
		mm = mm + satrec.no_unkozai * templ;
		xlm = mm + argpm + nodem;
		emsq = em * em;
		temp = 1.0 - emsq;
		nodem = fmod(nodem, twopi);
		argpm = fmod(argpm, twopi);
		xlm = fmod(xlm, twopi);
		mm = fmod(xlm - argpm - nodem, twopi);
		satrec.am = am;
		satrec.em = em;
		satrec.im = inclm;
		satrec.Om = nodem;
		satrec.om = argpm;
		satrec.mm = mm;
		satrec.nm = nm;
		sinim = sin(inclm);
		cosim = cos(inclm);
		ep = em;
		xincp = inclm;
		argpp = argpm;
		nodep = nodem;
		mp = mm;
		sinip = sinim;
		cosip = cosim;
		if (satrec.method == 'd')
		{
			{ const o_ = { ep: ep, inclp: xincp, nodep: nodep, argpp: argpp, mp: mp }; dpper(o_, satrec.e3, satrec.ee2, satrec.peo, satrec.pgho, satrec.pho, satrec.pinco, satrec.plo, satrec.se2, satrec.se3, satrec.sgh2, satrec.sgh3, satrec.sgh4, satrec.sh2, satrec.sh3, satrec.si2, satrec.si3, satrec.sl2, satrec.sl3, satrec.sl4, satrec.t, satrec.xgh2, satrec.xgh3, satrec.xgh4, satrec.xh2, satrec.xh3, satrec.xi2, satrec.xi3, satrec.xl2, satrec.xl3, satrec.xl4, satrec.zmol, satrec.zmos, satrec.inclo, 'n', satrec.operationmode); ep = o_.ep; xincp = o_.inclp; nodep = o_.nodep; argpp = o_.argpp; mp = o_.mp; }
			if (xincp < 0.0)
			{
				xincp = -xincp;
				nodep = nodep + pi;
				argpp = argpp - pi;
			}
			if ((ep < 0.0) || (ep > 1.0))
			{
				satrec.error = 3;
				return false;
			}
		}
		if (satrec.method == 'd')
		{
			sinip = sin(xincp);
			cosip = cos(xincp);
			satrec.aycof = -0.5*satrec.j3oj2*sinip;
			if (fabs(cosip + 1.0) > 1.5e-12)
				satrec.xlcof = -0.25 * satrec.j3oj2 * sinip * (3.0 + 5.0 * cosip) / (1.0 + cosip);
			else
				satrec.xlcof = -0.25 * satrec.j3oj2 * sinip * (3.0 + 5.0 * cosip) / temp4;
		}
		axnl = ep * cos(argpp);
		temp = 1.0 / (am * (1.0 - ep * ep));
		aynl = ep* sin(argpp) + temp * satrec.aycof;
		xl = mp + argpp + nodep + temp * satrec.xlcof * axnl;
		u = fmod(xl - nodep, twopi);
		eo1 = u;
		tem5 = 9999.9;
		ktr = 1;
		while ((fabs(tem5) >= 1.0e-12) && (ktr <= 10))
		{
			sineo1 = sin(eo1);
			coseo1 = cos(eo1);
			tem5 = 1.0 - coseo1 * axnl - sineo1 * aynl;
			tem5 = (u - aynl * coseo1 + axnl * sineo1 - eo1) / tem5;
			if (fabs(tem5) >= 0.95)
				tem5 = tem5 > 0.0 ? 0.95 : -0.95;
			eo1 = eo1 + tem5;
			ktr = ktr + 1;
		}
		ecose = axnl*coseo1 + aynl*sineo1;
		esine = axnl*sineo1 - aynl*coseo1;
		el2 = axnl*axnl + aynl*aynl;
		pl = am*(1.0 - el2);
		if (pl < 0.0)
		{
			satrec.error = 4;
			return false;
		}
		else
		{
			rl = am * (1.0 - ecose);
			rdotl = sqrt(am) * esine / rl;
			rvdotl = sqrt(pl) / rl;
			betal = sqrt(1.0 - el2);
			temp = esine / (1.0 + betal);
			sinu = am / rl * (sineo1 - aynl - axnl * temp);
			cosu = am / rl * (coseo1 - axnl + aynl * temp);
			su = atan2(sinu, cosu);
			sin2u = (cosu + cosu) * sinu;
			cos2u = 1.0 - 2.0 * sinu * sinu;
			temp = 1.0 / pl;
			temp1 = 0.5 * satrec.j2 * temp;
			temp2 = temp1 * temp;
			if (satrec.method == 'd')
			{
				cosisq = cosip * cosip;
				satrec.con41 = 3.0*cosisq - 1.0;
				satrec.x1mth2 = 1.0 - cosisq;
				satrec.x7thm1 = 7.0*cosisq - 1.0;
			}
			mrt = rl * (1.0 - 1.5 * temp2 * betal * satrec.con41) +
				0.5 * temp1 * satrec.x1mth2 * cos2u;
			su = su - 0.25 * temp2 * satrec.x7thm1 * sin2u;
			xnode = nodep + 1.5 * temp2 * cosip * sin2u;
			xinc = xincp + 1.5 * temp2 * cosip * sinip * cos2u;
			mvt = rdotl - nm * temp1 * satrec.x1mth2 * sin2u / satrec.xke;
			rvdot = rvdotl + nm * temp1 * (satrec.x1mth2 * cos2u +
				1.5 * satrec.con41) / satrec.xke;
			sinsu = sin(su);
			cossu = cos(su);
			snod = sin(xnode);
			cnod = cos(xnode);
			sini = sin(xinc);
			cosi = cos(xinc);
			xmx = -snod * cosi;
			xmy = cnod * cosi;
			ux = xmx * sinsu + cnod * cossu;
			uy = xmy * sinsu + snod * cossu;
			uz = sini * sinsu;
			vx = xmx * cossu - cnod * sinsu;
			vy = xmy * cossu - snod * sinsu;
			vz = sini * cossu;
			r[0] = (mrt * ux)* satrec.radiusearthkm;
			r[1] = (mrt * uy)* satrec.radiusearthkm;
			r[2] = (mrt * uz)* satrec.radiusearthkm;
			v[0] = (mvt * ux + rvdot * vx) * vkmpersec;
			v[1] = (mvt * uy + rvdot * vy) * vkmpersec;
			v[2] = (mvt * uz + rvdot * vz) * vkmpersec;
		}
		if (mrt < 1.0)
		{
			satrec.error = 6;
			return false;
		}
		return true;
	
}

export function gstime_SGP4(jdut1) {
    const tut1 = (jdut1 - 2451545.0) / 36525.0;
    let temp = -6.2e-6 * tut1 * tut1 * tut1 + 0.093104 * tut1 * tut1 + (876600.0 * 3600 + 8640184.812866) * tut1 + 67310.54841;
    temp = (temp * (pi / 180.0) / 240.0) % (2 * pi);
    return temp < 0.0 ? temp + 2 * pi : temp;
}

/** gravity constants of the reference code; element sets are generated with WGS 72 */
export function getgravconst(which) {
    const mus = which === "wgs84" ? 398600.5 : 398600.8;
    const radiusearthkm = which === "wgs84" ? 6378.137 : 6378.135;
    const j2 = which === "wgs84" ? 0.00108262998905 : 0.001082616;
    const j3 = which === "wgs84" ? -0.00000253215306 : -0.00000253881;
    const j4 = which === "wgs84" ? -0.00000161098761 : -0.00000165597;
    const xke = 60.0 / sqrt(radiusearthkm * radiusearthkm * radiusearthkm / mus);
    return { tumin: 1.0 / xke, mus, radiusearthkm, xke, j2, j3, j4, j3oj2: j3 / j2 };
}
